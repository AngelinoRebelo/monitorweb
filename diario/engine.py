"""Motor do Diário Oficial (DOERJ), chamado pelo servidor Node:

    python -m diario.engine --day 2026-09-30 --shared DATA/diario/shared --out DATA/diario/users/<id>/2026-09-30 \
        --config config.json [--reanalyze]

O jornal do dia (PDFs) e as respostas da IA ficam em --shared e servem a todos os usuários;
em --out ficam só os arquivos do usuário (trecho, análise, relatório). O progresso sai em
linhas JSON no stdout: {"stage", "progress"}; a última é {"done": {...}}, {"none": true} ou {"error"}.
A chave da IA vem de GROQ_API_KEY (ou OPENAI_API_KEY)."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx

from . import doerj, report

TZ = ZoneInfo("America/Sao_Paulo")
PROMPT_VERSION = 3
BATCH_CHARS = 6500

TIPOS = ["Nomeação", "Convocação", "Exoneração", "Designação", "Dispensa", "Cessão/Movimentação",
         "Aposentadoria", "Licença/Afastamento", "Sindicância", "Inquérito/PAD", "Penalidade",
         "Contrato/Licitação", "Pagamento/Dívida", "Comissão/Grupo de trabalho",
         "Norma (Resolução/Portaria)", "Conselho/Ata", "Outro"]

SYSTEM = """Você é analista de atos do Diário Oficial do Estado do Rio de Janeiro.
Recebe publicações de um órgão, cada uma com número (n) e página.
Extraia TODOS os atos: uma publicação pode ter vários (cada DESIGNA, EXONERA, NOMEIA, CONVOCA,
RECONHEÇO dívida, penalidade, sindicância, cessão etc. é um ato separado).
Dê atenção especial a NOMEAÇÕES e CONVOCAÇÕES (inclusive convocação de concursados, convocação
para posse, convocação de candidatos e nomeação em cargo efetivo ou em comissão): classifique-as
como "Nomeação" ou "Convocação" e nunca omita pessoas nomeadas ou convocadas.
Use só o que está escrito; não invente.
Responda apenas JSON:
{"atos":[{"n":<número da publicação>,"tipo":"<um de: %s>","titulo":"<até 8 palavras>",
"resumo":"<1 frase objetiva com o essencial>","pessoas":[{"nome":"<como no texto>","id":"<ID funcional ou vazio>",
"cargo":"<cargo ou função, ou vazio>"}],"empresa":"<razão social e CNPJ, ou vazio>",
"unidade":"<unidade/setor a que o ato se refere, ou vazio>","processo":"<nº do processo SEI, ou vazio>",
"data_ato":"<dd/mm/aaaa, ou vazio>","valor":<valor em reais como número, ou null>,
"relevancia":"alta|media|baixa"}]}
Relevância alta: nomeação, convocação ou exoneração (especialmente chefia/direção), penalidades,
valores acima de R$ 100 mil, normas que mudam regras ou rotinas. Nomes próprios em MAIÚSCULAS como no original.""" % ", ".join(TIPOS)

SYNTH = """Você resume atos do Diário Oficial para um servidor do órgão que quer saber, em 1 minuto,
o que saiu hoje. Recebe a lista de atos em JSON. Responda apenas JSON:
{"resumo":"<3 a 5 frases claras, em português do Brasil, com números e nomes quando importantes;
mencione nomeações e convocações quando houver>",
"destaques":["<até 6 itens curtos; priorize nomeações e convocações quando existirem>"]}"""

PROVIDERS = {
    "groq": ("Groq", "https://api.groq.com/openai/v1/chat/completions", "GROQ_API_KEY", "GROQ_CHAT_MODEL",
             "openai/gpt-oss-120b", 7000),
    "openai": ("OpenAI", "https://api.openai.com/v1/chat/completions", "OPENAI_API_KEY", "OPENAI_CHAT_MODEL",
               "gpt-4o-mini", 150000),
}


class EngineError(Exception):
    pass


def emit(**kw) -> None:
    print(json.dumps(kw, ensure_ascii=False), flush=True)


def accent_regex(term: str) -> re.Pattern:
    groups = {"a": "aáàâãä", "e": "eéèêë", "i": "iíìîï", "o": "oóòôõö", "u": "uúùûü", "c": "cç", "n": "nñ"}
    out = []
    for ch in doerj.norm(term):
        if ch == " ":
            out.append(r"\s+")
        elif ch in groups:
            out.append(f"[{groups[ch]}]")
        else:
            out.append(re.escape(ch))
    return re.compile(r"(?<!\w)" + "".join(out) + r"(?!\w)", re.I)


class Pacer:
    """Respeita o limite de tokens por minuto do provedor (janela deslizante de 60 s)."""

    def __init__(self, tpm: int) -> None:
        self.tpm = tpm
        self.used: list[tuple[float, int]] = []

    def wait(self, estimate: int) -> None:
        while True:
            now = time.time()
            self.used = [(t, n) for t, n in self.used if now - t < 60]
            if not self.used or sum(n for _, n in self.used) + estimate <= self.tpm:
                return
            pause = 60 - (now - self.used[0][0]) + 0.5
            emit(stage=f"Aguardando o limite por minuto da IA ({int(pause)} s)")
            time.sleep(min(pause, 5))

    def add(self, n: int) -> None:
        self.used.append((time.time(), n))


class AI:
    def __init__(self) -> None:
        self.provider = next((p for p, v in PROVIDERS.items() if os.environ.get(v[2], "").strip()), "")
        if self.provider:
            name, self.url, key_env, model_env, default, tpm = PROVIDERS[self.provider]
            self.name = name
            self.key = os.environ[key_env].strip()
            self.model = os.environ.get(model_env, "").strip() or default
            self.pacer = Pacer(tpm)

    def chat(self, system: str, user: str, max_out: int) -> str:
        body: dict = {"model": self.model, "temperature": 0.2, "response_format": {"type": "json_object"},
                      "reasoning_effort": "low", "max_completion_tokens": max_out,
                      "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
        optional = ("reasoning_effort", "max_completion_tokens", "temperature", "response_format")
        delay = 3.0
        with httpx.Client(headers={"Authorization": f"Bearer {self.key}"},
                          timeout=httpx.Timeout(180, connect=20)) as c:
            for attempt in range(8):
                try:
                    r = c.post(self.url, json=body)
                except httpx.HTTPError as e:
                    if attempt == 7:
                        raise EngineError(f"Falha de conexão com a {self.name}: {e}")
                    time.sleep(delay)
                    delay *= 2
                    continue
                if r.status_code == 200:
                    data = r.json()
                    self.pacer.add(int((data.get("usage") or {}).get("total_tokens") or 0))
                    return data["choices"][0]["message"]["content"] or ""
                text = r.text[:400]
                if r.status_code in (401, 403):
                    raise EngineError(f"A chave da API da {self.name} foi recusada.")
                dropped = [k for k in optional if k in body and r.status_code == 400 and k in text]
                if dropped:
                    for k in dropped:
                        body.pop(k)  # parâmetro opcional que o modelo não aceita
                    continue
                if r.status_code in (429, 500, 502, 503, 504) and attempt < 7:
                    try:
                        pause = min(float(r.headers.get("retry-after") or delay), 120.0)
                    except ValueError:
                        pause = delay
                    time.sleep(pause)
                    delay *= 2
                    continue
                raise EngineError(f"A {self.name} recusou o pedido ({r.status_code}): {text}")
        raise EngineError(f"A {self.name} está indisponível no momento.")

    def ask(self, cache_dir: Path, system: str, user: str, reanalyze: bool, max_out: int) -> dict:
        h = hashlib.sha1(f"{PROMPT_VERSION}|{self.provider}|{self.model}|{system}|{user}".encode()).hexdigest()[:16]
        cache = cache_dir / f"{h}.json"
        if cache.exists() and not reanalyze:
            return json.loads(cache.read_text())
        self.pacer.wait(len(system + user) // 3 + max_out)
        raw = re.sub(r"<think>.*?</think>", "", self.chat(system, user, max_out), flags=re.S)
        try:
            data = json.loads(raw)
        except ValueError:
            a, b = raw.find("{"), raw.rfind("}")
            try:
                data = json.loads(raw[a:b + 1]) if a >= 0 < b else {}
            except ValueError:
                data = {}
        if data and isinstance(data, dict):
            cache_dir.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(data, ensure_ascii=False))
        return data if isinstance(data, dict) else {}


def analyze(ai: AI, cache: Path, pubs: list[dict], reanalyze: bool, prog) -> list[dict]:
    pieces = []  # (n, página, texto)
    for p in pubs:
        for part in doerj.split_long(p["text"], BATCH_CHARS - 400):
            pieces.append((p["n"], p["page"], part))
    batches, cur, size = [], [], 0
    for piece in pieces:
        if cur and size + len(piece[2]) > BATCH_CHARS:
            batches.append(cur)
            cur, size = [], 0
        cur.append(piece)
        size += len(piece[2])
    if cur:
        batches.append(cur)

    by_n = {p["n"]: p for p in pubs}
    acts: list[dict] = []
    seen_n: set[int] = set()
    for batch in batches:
        user = json.dumps({"publicacoes": [{"n": n, "pagina": pg, "texto": t} for n, pg, t in batch]},
                          ensure_ascii=False)
        data = ai.ask(cache, SYSTEM, user, reanalyze, 3500)
        for a in data.get("atos") or []:
            if not isinstance(a, dict):
                continue
            try:
                n = int(a.get("n"))
            except (TypeError, ValueError):
                continue
            if n not in by_n:
                continue
            seen_n.add(n)
            tipo = a.get("tipo") if a.get("tipo") in TIPOS else "Outro"
            valor = a.get("valor")
            try:
                valor = float(valor) if valor not in (None, "") else None
            except (TypeError, ValueError):
                valor = None
            pessoas = [p for p in (a.get("pessoas") or []) if isinstance(p, dict) and p.get("nome")]
            acts.append({
                "n": n, "page": by_n[n]["page"], "doe_id": by_n[n].get("doe_id", ""), "tipo": tipo,
                "titulo": str(a.get("titulo") or "")[:120], "resumo": str(a.get("resumo") or "")[:600],
                "pessoas": [{"nome": str(p.get("nome", ""))[:120], "id": str(p.get("id") or "")[:30],
                             "cargo": str(p.get("cargo") or "")[:120]} for p in pessoas][:30],
                "empresa": str(a.get("empresa") or "")[:200], "unidade": str(a.get("unidade") or "")[:200],
                "processo": str(a.get("processo") or "")[:60], "data_ato": str(a.get("data_ato") or "")[:12],
                "valor": valor,
                "relevancia": a.get("relevancia") if a.get("relevancia") in ("alta", "media", "baixa") else "media",
            })
        prog(len({n for n, _, _ in batch}))
    for n, p in by_n.items():  # nada se perde: publicação que a IA não interpretou entra como está
        if n not in seen_n:
            acts.append({"n": n, "page": p["page"], "doe_id": p.get("doe_id", ""), "tipo": "Outro",
                         "titulo": "Publicação (não interpretada)", "resumo": p["text"][:500],
                         "pessoas": [], "empresa": "", "unidade": "", "processo": "", "data_ato": "",
                         "valor": None, "relevancia": "media"})
    acts.sort(key=lambda a: a["n"])
    return acts


def synthesize(ai: AI, cache: Path, name: str, acts: list[dict], reanalyze: bool) -> dict:
    if not acts:
        return {"resumo": "", "destaques": []}
    compact = [{"tipo": a["tipo"], "titulo": a["titulo"], "resumo": a["resumo"][:220],
                "unidade": a["unidade"][:80], "valor": a["valor"], "relevancia": a["relevancia"]}
               for a in acts][:120]
    user = json.dumps({"orgao": name, "atos": compact}, ensure_ascii=False)
    if len(user) > 16000:
        compact = [{k: v for k, v in c.items() if k != "resumo"} for c in compact]
        user = json.dumps({"orgao": name, "atos": compact}, ensure_ascii=False)[:16000]
    data = ai.ask(cache, SYNTH, user, reanalyze, 1500)
    destaques = [str(x)[:300] for x in (data.get("destaques") or []) if str(x).strip()][:6]
    return {"resumo": str(data.get("resumo") or "")[:1500], "destaques": destaques}


def fetch_edition(day: str, shared: Path, reanalyze: bool) -> dict | None:
    """Baixa (uma vez por dia, para todos) os cadernos e monta o jornal completo."""
    d = shared / day
    d.mkdir(parents=True, exist_ok=True)
    info_file = d / "edition.json"
    if info_file.exists() and not reanalyze:
        info = json.loads(info_file.read_text())
        if all((d / c["file"]).exists() for c in info["cadernos"]):
            return info
    emit(stage="Procurando a edição do dia", progress=0.02)
    import pymupdf

    with doerj.client() as c:
        cads = doerj.cadernos(date.fromisoformat(day), c)
        if not cads:
            return None
        files = []
        for i, cad in enumerate(cads, 1):
            f = d / f"caderno-{i}.pdf"
            if not f.exists():
                emit(stage=f"Baixando {cad.label} ({i}/{len(cads)})", progress=0.03 + 0.2 * i / len(cads))
                doerj.download(cad, f, c)
            files.append(f)
    emit(stage="Montando o jornal completo", progress=0.25)
    doerj.merge(files, d / "completo.pdf")
    pages, offset = [], 0
    for cad, f in zip(cads, files):
        with pymupdf.open(f) as doc:
            pages.append({"label": cad.label, "pages": doc.page_count, "offset": offset, "file": f.name})
            offset += doc.page_count
    info = {"number": doerj.edition_number(files[0]), "cadernos": pages, "pages_total": offset}
    info_file.write_text(json.dumps(info, ensure_ascii=False))
    return info


_EXECUTIVO = re.compile(r"^parte i\b")  # «Parte I (Poder Executivo)»; não pega «Parte IB» nem «Parte II»


def executive_blocks(info: dict, d: Path) -> list[doerj.Block]:
    """Blocos de todos os cadernos da Parte I (Poder Executivo), que às vezes vem dividida em
    mais de um PDF. As páginas ficam na numeração do jornal completo (offset do caderno)."""
    cads = [c for c in info["cadernos"] if _EXECUTIVO.match(doerj.norm(c["label"]))] or info["cadernos"][:1]
    blocks: list[doerj.Block] = []
    for c in cads:
        for b in doerj.read_blocks(d / c["file"]):
            b.page += c.get("offset", 0)
            blocks.append(b)
    return blocks


def run(day: str, shared: Path, out: Path, cfg: dict, reanalyze: bool) -> dict | None:
    info = fetch_edition(day, shared, reanalyze)
    if not info:
        return None
    d = shared / day
    out.mkdir(parents=True, exist_ok=True)
    files = [d / c["file"] for c in info["cadernos"]]

    emit(stage="Lendo a Parte I e localizando os órgãos", progress=0.3)
    blocks = executive_blocks(info, d)
    (shared / "orgaos.json").write_text(json.dumps(doerj.org_names(blocks), ensure_ascii=False))
    orgs, ranges = [], []
    for org in cfg.get("orgs") or []:
        secs = doerj.find_sections(blocks, org)
        pubs = doerj.publications(secs)
        rg = [(s.page_start, s.page_end) for s in secs]
        ranges += rg
        orgs.append({"org": org, "name": secs[0].name if secs else org, "found": bool(secs),
                     "ranges": rg, "pubs": [p.__dict__ for p in pubs]})
    merged: list[tuple[int, int]] = []
    for a, b in sorted(set(ranges)):
        if merged and a <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
        else:
            merged.append((a, b))
    trecho = out / "trecho.pdf"
    trecho.unlink(missing_ok=True)
    if merged:
        completo = d / "completo.pdf"
        if not completo.exists():
            doerj.merge(files, completo)
        doerj.extract_pages(completo, trecho, merged)

    ai = AI()
    cache = shared / "ia"
    total = sum(len(o["pubs"]) for o in orgs) or 1
    done = 0
    ai_note = ""
    for o in orgs:
        o.update(acts=[], resumo="", destaques=[])
        if not o["pubs"]:
            continue
        if not ai.provider:
            ai_note = "A análise por IA está desligada: o administrador precisa definir GROQ_API_KEY nos secrets do Fly."
            continue

        def prog(n: int, o=o) -> None:
            nonlocal done
            done += n
            emit(stage=f"Analisando {o['name']} com IA", progress=round(0.35 + 0.5 * done / total, 3))

        o["acts"] = analyze(ai, cache, o["pubs"], reanalyze, prog)
        emit(stage=f"Resumindo {o['name']}")
        o.update(synthesize(ai, cache, o["name"], o["acts"], reanalyze))

    mentions = []
    keywords = cfg.get("keywords") or []
    if keywords:
        emit(stage="Procurando as palavras-chave no jornal inteiro", progress=0.87)
        pats = [(k, accent_regex(k)) for k in keywords]
        for cad, f in zip(info["cadernos"], files):
            for pno, text in enumerate(doerj.page_texts(f), 1):
                for k, pat in pats:
                    for m in pat.finditer(text):
                        a, b = max(0, m.start() - 170), min(len(text), m.end() + 170)
                        mentions.append({"keyword": k, "caderno": cad["label"], "page": pno,
                                         "page_full": cad["offset"] + pno,
                                         "snippet": ("…" if a else "") + text[a:b].replace("\n", " ")
                                         + ("…" if b < len(text) else ""),
                                         "start": m.start() - a + (1 if a else 0), "len": m.end() - m.start()})

    emit(stage="Gerando o relatório", progress=0.92)
    data = {"date": day, "number": info["number"], "cadernos": info["cadernos"], "pages_total": info["pages_total"],
            "orgs": orgs, "mentions": mentions, "keywords": keywords, "ai_note": ai_note,
            "generated": datetime.now(TZ).strftime("%d/%m/%Y %H:%M")}
    (out / "analise.json").write_text(json.dumps(data, ensure_ascii=False, indent=1))
    html = report.build_html(data)
    (out / "relatorio.html").write_text(html, encoding="utf-8")
    report.to_pdf(html, out / "relatorio.pdf")
    (out / "email.html").write_text(report.email_html(data), encoding="utf-8")
    return {
        "number": info["number"], "pages_total": info["pages_total"], "ai_note": ai_note,
        "cadernos": [{k: c[k] for k in ("label", "pages")} for c in info["cadernos"]],
        "orgs": [{
            "name": o["name"], "found": o["found"], "pubs": len(o["pubs"]), "acts": len(o["acts"]),
            "nomeacoes": sum(1 for a in o["acts"] if a.get("tipo") == "Nomeação"),
            "convocacoes": sum(1 for a in o["acts"] if a.get("tipo") == "Convocação"),
            "ranges": o["ranges"],
        } for o in orgs],
        "mentions": len(mentions),
        "files": [n for n in ("relatorio.pdf", "trecho.pdf") if (out / n).exists()],
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--day", required=True)
    ap.add_argument("--shared", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--config", required=True, type=Path)
    ap.add_argument("--reanalyze", action="store_true")
    a = ap.parse_args(argv)
    try:
        date.fromisoformat(a.day)
        cfg = json.loads(a.config.read_text())
        result = run(a.day, a.shared, a.out, cfg, a.reanalyze)
    except (EngineError, doerj.DoerjError) as e:
        emit(error=str(e))
        return 1
    except httpx.HTTPError as e:
        emit(error=f"Falha ao acessar a IOERJ: {e}")
        return 1
    except Exception as e:  # noqa: BLE001
        import traceback
        traceback.print_exc()
        emit(error=f"Erro inesperado: {e}")
        return 1
    if result is None:
        emit(none=True)
    else:
        emit(done=result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
