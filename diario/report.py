"""Relatório da análise do Diário Oficial: HTML (página e PDF via WeasyPrint) e
versões curtas para Telegram, e-mail e WhatsApp."""

from __future__ import annotations

from collections import Counter
from datetime import date
from html import escape as e
from pathlib import Path

ORDER = ["Nomeação", "Convocação", "Exoneração", "Designação", "Dispensa", "Cessão/Movimentação",
         "Aposentadoria", "Licença/Afastamento", "Penalidade", "Sindicância", "Inquérito/PAD",
         "Contrato/Licitação", "Pagamento/Dívida", "Comissão/Grupo de trabalho",
         "Norma (Resolução/Portaria)", "Conselho/Ata", "Outro"]

CSS = """
@page { size: A4; margin: 15mm 14mm 17mm 14mm;
  @bottom-left { content: "MonitorWeb · análise automática do DOERJ — confira sempre no original"; font-size: 7pt; color: #7a8591; }
  @bottom-right { content: "Página " counter(page) " de " counter(pages); font-size: 7pt; color: #7a8591; } }
* { box-sizing: border-box; }
body { font-family: "DejaVu Sans", "Noto Sans", Arial, sans-serif; font-size: 9.3pt; line-height: 1.42; color: #1b1f24; margin: 0; }
@media screen { body { max-width: 980px; margin: 24px auto; padding: 0 18px 40px; font-size: 15px; background: #fff; } }
header.capa { border-bottom: 3px solid #0b3d6e; padding-bottom: 8px; margin-bottom: 14px; }
.org-top { font-size: .78em; letter-spacing: .08em; text-transform: uppercase; color: #0b3d6e; font-weight: bold; }
h1 { font-size: 1.75em; margin: 4px 0 2px; color: #0b3d6e; }
.sub { color: #4a5561; font-size: .92em; }
h2 { font-size: 1.3em; color: #0b3d6e; border-bottom: 1px solid #c9d3de; padding-bottom: 3px; margin: 20px 0 8px; }
h2 .pg { font-size: .7em; color: #4a5561; font-weight: normal; }
h3 { font-size: 1.05em; margin: 14px 0 5px; color: #203040; }
.cards { display: flex; gap: 8px; margin: 8px 0 10px; flex-wrap: wrap; }
.card { flex: 1 1 0; min-width: 110px; border: 1px solid #d5dde6; border-radius: 6px; padding: 7px 9px; background: #f6f9fc; }
.card b { display: block; font-size: 1.45em; color: #0b3d6e; }
.card span { font-size: .8em; color: #4a5561; }
.resumo { background: #eef4fb; border-left: 4px solid #0b3d6e; padding: 8px 11px; margin: 8px 0; border-radius: 0 6px 6px 0; }
.destaques { background: #fff7e6; border-left: 4px solid #d98b00; padding: 7px 11px 7px 26px; margin: 8px 0; border-radius: 0 6px 6px 0; }
.destaques li { margin: 2px 0; }
table { width: 100%; border-collapse: collapse; margin: 4px 0 8px; font-size: .92em; }
th { background: #0b3d6e; color: #fff; text-align: left; padding: 4px 6px; font-weight: bold; }
td { border-bottom: 1px solid #e1e7ee; padding: 4px 6px; vertical-align: top; }
tr { page-break-inside: avoid; }
td.pg, th.pg { width: 34px; text-align: center; }
td.val { white-space: nowrap; text-align: right; }
.pess { font-weight: bold; }
.id { color: #5a6570; font-size: .88em; font-weight: normal; }
.alta { display: inline-block; background: #c62828; color: #fff; font-size: .72em; padding: 0 5px; border-radius: 3px; margin-right: 4px; font-weight: bold; }
.muted { color: #5a6570; }
.aviso { border: 1px solid #e0b252; background: #fffaf0; padding: 7px 10px; border-radius: 6px; margin: 8px 0; }
.ment { border-bottom: 1px solid #e1e7ee; padding: 5px 0; }
mark { background: #ffe58a; padding: 0 1px; }
.total td { font-weight: bold; border-top: 2px solid #0b3d6e; }
footer { margin-top: 18px; font-size: .8em; color: #5a6570; border-top: 1px solid #c9d3de; padding-top: 6px; }
"""


def _brl(v: float) -> str:
    s = f"{v:,.2f}"
    return "R$ " + s.replace(",", "X").replace(".", ",").replace("X", ".")


def _nice(day: str) -> str:
    return date.fromisoformat(day).strftime("%d/%m/%Y")


def _weekday(day: str) -> str:
    return ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado",
            "domingo"][date.fromisoformat(day).weekday()]


def _ranges(rg: list) -> str:
    parts = [f"{a}" if a == b else f"{a}–{b}" for a, b in rg]
    return ("página " if len(parts) == 1 and "–" not in parts[0] else "páginas ") + ", ".join(parts)


def _people(a: dict) -> str:
    out = []
    for p in a["pessoas"][:6]:
        s = f'<span class="pess">{e(p["nome"])}</span>'
        extra = " · ".join(x for x in (f'ID {p["id"]}' if p["id"] else "", p["cargo"]) if x)
        if extra:
            s += f'<br><span class="id">{e(extra)}</span>'
        out.append(s)
    if len(a["pessoas"]) > 6:
        out.append(f'<span class="id">+{len(a["pessoas"]) - 6} pessoas</span>')
    if a.get("empresa"):
        out.append(f'<span class="pess">{e(a["empresa"])}</span>')
    return "<br>".join(out) or '<span class="muted">—</span>'


def _org_html(o: dict) -> str:
    acts = o.get("acts") or []
    h = [f'<h2>{e(o["name"])} <span class="pg">· {_ranges(o["ranges"])} da Parte I</span></h2>'
         if o["found"] else f'<h2>{e(o["name"])}</h2>']
    if not o["found"]:
        h.append('<p class="muted">Nenhuma publicação deste órgão nesta edição.</p>')
        return "".join(h)
    tipos = Counter(a["tipo"] for a in acts)
    total = sum(a["valor"] or 0 for a in acts if a["tipo"] == "Pagamento/Dívida")
    cards = [(len(o["pubs"]), "publicações"), (len(acts), "atos")]
    cards += [(n, t.lower()) for t, n in tipos.most_common() if t != "Outro"][:2]
    if total:
        cards.append((_brl(total), "em pagamentos/dívidas"))
    h.append('<div class="cards">' + "".join(f'<div class="card"><b>{e(str(v))}</b><span>{e(t)}</span></div>'
                                             for v, t in cards) + "</div>")
    if o.get("resumo"):
        h.append(f'<div class="resumo"><b>Resumo.</b> {e(o["resumo"])}</div>')
    if o.get("destaques"):
        h.append('<ul class="destaques">' + "".join(f"<li>{e(x)}</li>" for x in o["destaques"]) + "</ul>")
    if not acts and o["pubs"]:
        h.append('<h3>Publicações</h3><table><tr><th class="pg">Pág.</th><th>Texto</th></tr>')
        for p in o["pubs"]:
            h.append(f'<tr><td class="pg">{p["page"]}</td><td>{e(p["text"][:1500])}</td></tr>')
        h.append("</table>")
        return "".join(h)
    for tipo in ORDER:
        group = [a for a in acts if a["tipo"] == tipo]
        if not group:
            continue
        money = tipo in ("Pagamento/Dívida", "Contrato/Licitação") and any(a["valor"] for a in group)
        h.append(f"<h3>{e(tipo)} ({len(group)})</h3><table><tr><th style='width:26%'>Pessoa / empresa</th>"
                 f"<th>Ato</th><th style='width:20%'>Unidade · processo</th>"
                 + ("<th class='val'>Valor</th>" if money else "") + "<th class='pg'>Pág.</th></tr>")
        group.sort(key=lambda a: (a["relevancia"] != "alta", a["n"]))
        for a in group:
            badge = '<span class="alta">IMPORTANTE</span>' if a["relevancia"] == "alta" else ""
            where = "<br>".join(e(x) for x in (a["unidade"], a["processo"]) if x) or '<span class="muted">—</span>'
            date_ato = f' <span class="muted">({e(a["data_ato"])})</span>' if a["data_ato"] else ""
            h.append(f"<tr><td>{_people(a)}</td><td>{badge}<b>{e(a['titulo'])}</b>{date_ato}<br>{e(a['resumo'])}</td>"
                     f"<td>{where}</td>" + (f"<td class='val'>{_brl(a['valor']) if a['valor'] else ''}</td>"
                                            if money else "") + f"<td class='pg'>{a['page']}</td></tr>")
        if money:
            s = sum(a["valor"] or 0 for a in group)
            h.append(f"<tr class='total'><td colspan='3'>Total</td><td class='val'>{_brl(s)}</td><td></td></tr>")
        h.append("</table>")
    return "".join(h)


def _mentions_html(data: dict) -> str:
    if not data.get("keywords"):
        return ""
    h = ["<h2>Palavras-chave no jornal inteiro</h2>"]
    ms = data.get("mentions") or []
    if not ms:
        h.append(f'<p class="muted">Nenhuma ocorrência de: {e(", ".join(data["keywords"]))}.</p>')
        return "".join(h)
    for kw in data["keywords"]:
        group = [m for m in ms if m["keyword"] == kw]
        if not group:
            continue
        h.append(f"<h3>{e(kw)} ({len(group)})</h3>")
        for m in group[:40]:
            s, a, n = m["snippet"], m["start"], m["len"]
            snip = e(s[:a]) + "<mark>" + e(s[a:a + n]) + "</mark>" + e(s[a + n:])
            h.append(f'<div class="ment"><b>{e(m["caderno"])}, p. {m["page"]}</b> '
                     f'<span class="muted">(p. {m["page_full"]} do jornal completo)</span><br>{snip}</div>')
    return "".join(h)


def build_html(data: dict) -> str:
    cad = " · ".join(f'{c["label"]}: {c["pages"]} p.' for c in data["cadernos"])
    body = [f"""<header class="capa"><div class="org-top">Diário Oficial do Estado do Rio de Janeiro</div>
<h1>Análise do dia {_nice(data["date"])}</h1>
<div class="sub">{_weekday(data["date"]).capitalize()} · edição nº {e(data["number"] or "?")} · {data["pages_total"]} páginas
· gerado em {e(data["generated"])}</div><div class="sub">{e(cad)}</div></header>"""]
    if data.get("ai_note"):
        body.append(f'<div class="aviso">{e(data["ai_note"])}</div>')
    for o in data["orgs"]:
        body.append(_org_html(o))
    body.append(_mentions_html(data))
    body.append("<footer>Análise gerada automaticamente: o texto de cada publicação foi lido do PDF oficial da "
                "IOERJ e interpretado por inteligência artificial. Nomes, números e valores devem ser conferidos "
                "no original (as páginas estão indicadas em cada ato).</footer>")
    return (f'<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width, initial-scale=1">'
            f'<title>DOERJ {_nice(data["date"])} — análise</title><style>{CSS}</style></head>'
            f'<body>{"".join(body)}</body></html>')


def to_pdf(html: str, dst: Path) -> None:
    from weasyprint import HTML
    HTML(string=html).write_pdf(dst)


# ---------------------------------------------------------------- versões curtas


def _org_line(o: dict) -> str:
    if not o["found"]:
        return f"{o['name']}: nada publicado hoje."
    acts = o.get("acts") or []
    rg = ", ".join(f"{a}" if a == b else f"{a}-{b}" for a, b in o["ranges"])
    return f"{o['name']}: {len(o['pubs'])} publicações, {len(acts) or '—'} atos (p. {rg})"


def summary_html(data: dict) -> str:
    """Mensagem do Telegram (HTML simples)."""
    out = [f"<b>Diário Oficial RJ — {_nice(data['date'])}</b> (nº {e(data['number'] or '?')})"]
    for o in data["orgs"]:
        out.append(f"\n<b>{e(_org_line(o))}</b>")
        if o.get("resumo"):
            out.append(e(o["resumo"]))
        for d in o.get("destaques") or []:
            out.append(f"• {e(d)}")
    if data.get("keywords"):
        ms = data.get("mentions") or []
        if ms:
            kws = Counter(m["keyword"] for m in ms)
            out.append("\n<b>Palavras-chave:</b> " + e("; ".join(f"{k} ({n})" for k, n in kws.items())))
        else:
            out.append("\nPalavras-chave: nenhuma ocorrência.")
    out.append("\nRelatório completo em PDF a seguir.")
    return "\n".join(out)


def summary_text(data: dict) -> str:
    """Mensagem do WhatsApp (texto puro, *negrito*)."""
    out = [f"*Diário Oficial RJ — {_nice(data['date'])}* (nº {data['number'] or '?'})"]
    for o in data["orgs"]:
        out.append(f"\n*{_org_line(o)}*")
        if o.get("resumo"):
            out.append(o["resumo"])
        for d in (o.get("destaques") or [])[:4]:
            out.append(f"• {d}")
    ms = data.get("mentions") or []
    if data.get("keywords"):
        kws = Counter(m["keyword"] for m in ms)
        out.append("\nPalavras-chave: " + ("; ".join(f"{k} ({n})" for k, n in kws.items()) if ms else "nenhuma."))
    return "\n".join(out)


def email_html(data: dict) -> str:
    parts = [f"<h2 style='margin:0 0 12px;color:#0f2f24'>Diário Oficial RJ — {_nice(data['date'])} (nº {e(data['number'] or '?')})</h2>"]
    for o in data["orgs"]:
        parts.append(f"<h3>{e(_org_line(o))}</h3>")
        if o.get("resumo"):
            parts.append(f"<p>{e(o['resumo'])}</p>")
        if o.get("destaques"):
            parts.append("<ul>" + "".join(f"<li>{e(d)}</li>" for d in o["destaques"]) + "</ul>")
    ms = data.get("mentions") or []
    if data.get("keywords"):
        kws = Counter(m["keyword"] for m in ms)
        parts.append("<p><b>Palavras-chave:</b> " + (e("; ".join(f"{k} ({n})" for k, n in kws.items()))
                                                    if ms else "nenhuma ocorrência.") + "</p>")
    parts.append(
        "<p style='color:#5a6570'>A análise em PDF e, conforme a sua configuração, o trecho "
        "e/ou o jornal completo da edição seguem em anexo.</p>"
    )
    return "<div style='font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#123126'>" + "".join(parts) + "</div>"
