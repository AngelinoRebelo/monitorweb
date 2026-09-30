"""Diário Oficial do Estado do Rio de Janeiro (IOERJ): localizar a edição de um dia,
baixar os cadernos, ler o texto na ordem das colunas e separar seções e publicações."""

from __future__ import annotations

import base64
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import httpx

BASE = "https://www.ioerj.com.br/portal/modules/conteudoonline/"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36"}


class DoerjError(Exception):
    pass


def norm(s: str) -> str:
    """Minúsculas, sem acentos e com espaços simples — para comparar nomes."""
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s.lower()).strip()


# ---------------------------------------------------------------- download


@dataclass
class Caderno:
    label: str
    pd: str

    @property
    def pdf_url(self) -> str:
        return f"{BASE}mostra_edicao.php?k={self.pd[:12]}P{self.pd[12:]}"


def _decode_session(s: str) -> str:
    for _ in range(3):
        s = base64.b64decode(s).decode()
    return s[:36]


def cadernos(day: date, client: httpx.Client) -> list[Caderno]:
    """Cadernos publicados no dia (vazio se não houve edição)."""
    code = base64.b64encode(day.strftime("%Y%m%d").encode()).decode()
    r = client.get(f"{BASE}do_seleciona_edicao.php", params={"data": code})
    r.raise_for_status()
    html = r.content.decode("utf-8", "replace")
    if "mostra_edicao.php?session=" not in html:
        html = r.content.decode("latin-1")
    out = []
    for session, label in re.findall(r'href="mostra_edicao\.php\?session=([^"]+)"[^>]*>([^<]+)', html):
        try:
            pd = _decode_session(session)
        except (ValueError, UnicodeDecodeError):
            continue
        label = re.sub(r"\s+", " ", label).strip()
        if re.fullmatch(r"[0-9A-F-]{36}", pd) and all(c.pd != pd for c in out):
            out.append(Caderno(label, pd))
    return out


def download(c: Caderno, dst: Path, client: httpx.Client) -> None:
    with client.stream("GET", c.pdf_url, headers={"Referer": f"{BASE}mostra_edicao.php"}) as r:
        r.raise_for_status()
        tmp = dst.with_suffix(".part")
        with open(tmp, "wb") as f:
            for chunk in r.iter_bytes(1 << 16):
                f.write(chunk)
    if tmp.read_bytes()[:5] != b"%PDF-":
        tmp.unlink()
        raise DoerjError(f"A IOERJ não devolveu um PDF para «{c.label}».")
    tmp.replace(dst)


def client() -> httpx.Client:
    return httpx.Client(headers=UA, timeout=httpx.Timeout(60, connect=20), follow_redirects=True)


# ---------------------------------------------------------------- leitura


@dataclass
class Block:
    page: int
    text: str
    heading: bool = False


@dataclass
class Section:
    name: str
    page_start: int
    page_end: int
    blocks: list[Block] = field(default_factory=list)


@dataclass
class Publication:
    n: int
    page: int
    text: str
    doe_id: str = ""


_SPACED = re.compile(r"(?<!\S)((?:[0-9A-ZÀ-Ý/.\-]{1,2} ){4,}[0-9A-ZÀ-Ý/.\-]{1,2})(?!\S)")


def _clean(text: str) -> str:
    # texto justificado às vezes sai «2 1 0 0 0 1 / 11 2 8» ou «VA L C A N T E»
    text = _SPACED.sub(lambda m: m.group(1).replace(" ", ""), text)
    return re.sub(r"[ \t]+", " ", text).strip()


def _join_lines(lines: list[str]) -> str:
    out = ""
    for ln in lines:
        ln = ln.strip()
        if not ln:
            continue
        if out.endswith("-") and len(out) > 1 and out[-2].isalpha() and ln[:1].isalpha():
            a, b = out[-2], ln[0]
            if a.islower() == b.islower():
                out = out[:-1] + ln  # hifenização: «Po-lícia», «ISI-DORO»
            else:
                out += ln  # palavra composta: «Diretor-Geral»
        elif out.endswith("-") and ln[:1].isdigit():
            out += ln  # «SEI-» + «210001/…»
        elif out:
            out += " " + ln
        else:
            out = ln
    return _clean(out)


def read_blocks(pdf: Path) -> list[Block]:
    """Blocos de texto na ordem de leitura: página, coluna (3 colunas), altura.
    Títulos de seção (nome do órgão) têm fonte própria, em negrito ~10pt."""
    import pymupdf

    blocks: list[Block] = []
    with pymupdf.open(pdf) as doc:
        for pno, page in enumerate(doc, 1):
            w, h = page.rect.width, page.rect.height
            left, right = w * 0.063, w * 0.937  # margens do DOERJ
            col_w = (right - left) / 3
            items = []
            for b in page.get_text("dict")["blocks"]:
                lines = [ln for ln in b.get("lines", []) if "".join(s["text"] for s in ln["spans"]).strip()]
                if not lines:
                    continue
                x0, y0, x1, y1 = b["bbox"]
                if y1 < h * 0.065 or y0 > h * 0.975:
                    continue  # cabeçalho e rodapé da página
                spans = [s for ln in lines for s in ln["spans"] if s["text"].strip()]
                big = max(spans, key=lambda s: len(s["text"]))
                heading = 9.5 <= big["size"] <= 10.6 and ("Bold" in big["font"] or big["flags"] & 16) \
                    and "Galliard" in big["font"]
                col = min(2, max(0, int(((x0 + x1) / 2 - left) // col_w)))
                if x1 - x0 > col_w * 1.6:
                    col = min(2, max(0, int((x0 - left + 5) // col_w)))
                text = _join_lines(["".join(s["text"] for s in ln["spans"]) for ln in lines])
                items.append((col, y0, x0, Block(pno, text, bool(heading))))
            items.sort(key=lambda t: (t[0], round(t[1], 1), t[2]))
            for *_, blk in items:
                if blk.heading and blocks and blocks[-1].heading and blocks[-1].page == pno:
                    blocks[-1].text += " " + blk.text  # título em duas linhas
                else:
                    blocks.append(blk)
    return blocks


def sections(blocks: list[Block]) -> list[Section]:
    out: list[Section] = []
    for b in blocks:
        if b.heading:
            out.append(Section(b.text, b.page, b.page))
        elif out:
            out[-1].blocks.append(b)
            out[-1].page_end = b.page
    return out


def find_sections(blocks: list[Block], org: str) -> list[Section]:
    """Todas as seções cujo título contém o nome do órgão (atos e, mais adiante, editais)."""
    key = norm(org)
    return [s for s in sections(blocks) if key and key in norm(s.name)]


def org_names(blocks: list[Block]) -> list[str]:
    seen: dict[str, str] = {}
    for s in sections(blocks):
        name = re.sub(r"\s+", " ", s.name).strip()
        if 6 < len(name) < 140 and not name.isupper():
            seen.setdefault(norm(name), name)
    return sorted(seen.values(), key=norm)


_ID = re.compile(r"\bId:\s*(\d{5,9})\b")


def publications(secs: list[Section]) -> list[Publication]:
    """Cada publicação do DOERJ termina com «Id: <número>»."""
    pubs: list[Publication] = []
    buf: list[str] = []
    page = 0
    for s in secs:
        for b in s.blocks:
            if not buf:
                page = b.page
            parts = _ID.split(b.text)
            # parts = [texto, id, texto, id, ..., resto]
            for i in range(0, len(parts) - 1, 2):
                buf.append(parts[i])
                text = _clean(" ".join(buf))
                if text:
                    pubs.append(Publication(len(pubs) + 1, page, text, parts[i + 1]))
                buf, page = [], b.page
            if parts[-1].strip():
                buf.append(parts[-1])
    rest = _clean(" ".join(buf))
    if rest:
        pubs.append(Publication(len(pubs) + 1, page, rest))
    return pubs


_ACT_HEAD = re.compile(r"\b(?:ATOS?|DESPACHOS?|PORTARIAS?|RESOLU[CÇ][AÃ]O|RESOLU[CÇ][OÕ]ES) D[OA]S? ")


def split_long(text: str, limit: int) -> list[str]:
    """Divide uma publicação longa antes de cada «UNIDADE … ATO DO DIRETOR», para que
    cada parte leve consigo o nome da unidade; em último caso, entre frases."""
    if len(text) <= limit:
        return [text]
    cuts = set()
    for m in _ACT_HEAD.finditer(text):
        i = m.start()
        # recua sobre o nome da unidade em maiúsculas que antecede o ato
        words = text[:i].rstrip().split(" ")
        j = len(words)
        while j > 0:
            w = words[j - 1]
            if not re.fullmatch(r"[A-ZÀ-Ý0-9ºª,()\-]+", w or "x") or re.search(r"\d{4}", w):
                break  # fim do ato anterior (ponto, nº de processo…)
            j -= 1
        start = len(" ".join(words[:j])) + (1 if j else 0)
        if 0 < start < len(text):
            cuts.add(start)
    parts, cur = [], 0
    points = sorted(cuts) + [len(text)]
    last_ok = None
    for p in points:
        if p - cur > limit and last_ok and last_ok > cur:
            parts.append(text[cur:last_ok])
            cur = last_ok
        last_ok = p
    parts.append(text[cur:])
    out = []
    for part in parts:
        while len(part) > limit:  # sem cabeçalhos: corta na última frase que cabe
            k = part.rfind(". ", 0, limit)
            k = k + 1 if k > limit // 3 else limit
            out.append(part[:k].strip())
            part = part[k:]
        if part.strip():
            out.append(part.strip())
    return out


def edition_number(pdf: Path) -> str:
    import pymupdf
    with pymupdf.open(pdf) as doc:
        text = doc[0].get_text()[:3000]
    m = re.search(r"N[º°o]\s*(\d{1,4})", text)
    return m.group(1) if m else ""


def page_texts(pdf: Path) -> list[str]:
    """Texto de cada página (ordem das colunas) para busca de palavras-chave."""
    pages: dict[int, list[str]] = {}
    for b in read_blocks(pdf):
        pages.setdefault(b.page, []).append(b.text)
    import pymupdf
    with pymupdf.open(pdf) as doc:
        n = doc.page_count
    return ["\n".join(pages.get(i, [])) for i in range(1, n + 1)]


def extract_pages(src: Path, dst: Path, ranges: list[tuple[int, int]]) -> None:
    import pymupdf
    with pymupdf.open(src) as doc, pymupdf.open() as out:
        for a, b in ranges:
            out.insert_pdf(doc, from_page=a - 1, to_page=b - 1)
        out.save(dst, garbage=3, deflate=True)


def merge(files: list[Path], dst: Path) -> int:
    import pymupdf
    with pymupdf.open() as out:
        for f in files:
            with pymupdf.open(f) as d:
                out.insert_pdf(d)
        out.save(dst, garbage=3, deflate=True)
        return out.page_count
