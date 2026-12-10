import json

from diario import doerj, engine, report


def test_join_lines_hifenizacao():
    assert doerj._join_lines(["Secretaria de Estado de Po-", "lícia Penal"]) == "Secretaria de Estado de Polícia Penal"
    assert doerj._join_lines(["JOSÉ ISI-", "DORO"]) == "JOSÉ ISIDORO"
    assert doerj._join_lines(["o Diretor-", "Geral"]) == "o Diretor-Geral"
    assert doerj._join_lines(["Processo nº SEI-", "210001/000123/2026"]) == "Processo nº SEI-210001/000123/2026"


def test_clean_letras_espacadas():
    assert doerj._clean("servidor  VA L C A N T E  lotado") == "servidor VALCANTE lotado"


def _sec(*texts, page=38):
    return [doerj.Section("Secretaria de Estado de Polícia Penal", page, page,
                          [doerj.Block(page, t) for t in texts])]


def test_publicacoes_separadas_por_id():
    pubs = doerj.publications(_sec("ATO DO SECRETÁRIO Exonera Fulano. Id: 1234567 RESOLUÇÃO SEPPEN",
                                   "nº 10 Designa Beltrano. Id: 7654321 texto sem fim"))
    assert [p.doe_id for p in pubs] == ["1234567", "7654321", ""]
    assert pubs[0].text == "ATO DO SECRETÁRIO Exonera Fulano."
    assert pubs[1].text == "RESOLUÇÃO SEPPEN nº 10 Designa Beltrano."


def test_find_sections_ignora_acentos():
    blocks = [doerj.Block(1, "Secretaria de Estado de Policia Penal", True), doerj.Block(1, "corpo"),
              doerj.Block(2, "Secretaria de Estado de Saúde", True), doerj.Block(2, "outro")]
    secs = doerj.find_sections(blocks, "secretaria de estado de polícia penal")
    assert len(secs) == 1 and secs[0].blocks[0].text == "corpo"


def test_split_long_corta_antes_da_unidade():
    a = "UNIDADE PRISIONAL BANGU 1 ATO DO DIRETOR " + "Designa servidor. " * 20
    b = "PROCESSO Nº SEI-210001/000123/2026. CADEIA PÚBLICA X ATO DO DIRETOR " + "Concede férias. " * 20
    parts = doerj.split_long(a + b, 450)
    assert len(parts) == 2
    assert parts[1].startswith("CADEIA PÚBLICA X ATO DO DIRETOR")
    assert "SEI-210001" in parts[0]


def test_palavra_chave_ignora_acentos_e_maiusculas():
    rx = engine.accent_regex("Nelson Hungria")
    assert rx.search("Penitenciária NELSON  HUNGRIA, em Bangu")
    assert rx.search("penitenciaria nélson hungria")
    assert not rx.search("NelsonHungriaX")


def test_analise_com_ia_e_cache(monkeypatch, tmp_path):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    ai = engine.AI()
    calls = []

    def fake_chat(system, user, max_out):
        calls.append(user)
        return json.dumps({"atos": [{"n": 1, "tipo": "Exoneração", "titulo": "Exonera Fulano", "resumo": "r",
                                     "pessoas": [{"nome": "FULANO", "id": "123"}], "valor": "10,5",
                                     "relevancia": "alta"},
                                    {"n": 99, "tipo": "Outro"}]})

    monkeypatch.setattr(ai, "chat", fake_chat)
    pubs = [{"n": 1, "page": 38, "text": "Exonera FULANO.", "doe_id": "1"},
            {"n": 2, "page": 39, "text": "Texto que a IA ignorou.", "doe_id": "2"}]
    acts = engine.analyze(ai, tmp_path, pubs, False, lambda n: None)
    assert [a["n"] for a in acts] == [1, 2]
    assert acts[0]["tipo"] == "Exoneração" and acts[0]["valor"] is None and acts[0]["pessoas"][0]["cargo"] == ""
    assert acts[1]["titulo"] == "Publicação (não interpretada)"
    engine.analyze(ai, tmp_path, pubs, False, lambda n: None)
    assert len(calls) == 1  # segunda vez vem do cache compartilhado


def test_relatorio_e_email():
    act = {"n": 1, "tipo": "Pagamento/Dívida", "titulo": "Reconhece dívida", "resumo": "Pagamento de <atrasados>",
           "pessoas": [{"nome": "FULANO", "id": "123", "cargo": ""}], "empresa": "", "unidade": "", "processo": "",
           "valor": 1234.5, "relevancia": "alta", "data_ato": "", "page": 39}
    data = {"date": "2026-09-30", "number": "179", "pages_total": 92, "generated": "30/09/2026 07:05",
            "cadernos": [{"label": "Parte I", "pages": 60}], "keywords": ["Fulano"], "mentions": [],
            "orgs": [{"name": "Secretaria de Estado de Polícia Penal", "found": True, "ranges": [[38, 40]],
                      "pubs": [{"page": 39, "text": "x"}], "acts": [act], "resumo": "Resumo <b>.", "destaques": []}]}
    html = report.build_html(data)
    assert "R$ 1.234,50" in html and "IMPORTANTE" in html and "&lt;atrasados&gt;" in html
    mail = report.email_html(data)
    assert "Resumo &lt;b&gt;." in mail and "1 publicações, 1 atos" in mail


def test_parte_i_em_varios_cadernos(monkeypatch, tmp_path):
    """A Parte I às vezes vem em dois PDFs: os dois são lidos, com páginas do jornal completo."""
    por_arquivo = {
        "caderno-1.pdf": [doerj.Block(1, "Secretaria de Estado de Educação", True), doerj.Block(2, "ato A")],
        "caderno-2.pdf": [doerj.Block(1, "Controladoria Geral do Estado", True), doerj.Block(3, "ato B")],
        "caderno-3.pdf": [doerj.Block(1, "Plenário", True)],
        "caderno-4.pdf": [doerj.Block(1, "Atos da Mesa Diretora", True)],
    }
    monkeypatch.setattr(doerj, "read_blocks", lambda f: [doerj.Block(b.page, b.text, b.heading)
                                                         for b in por_arquivo[f.name]])
    info = {"cadernos": [
        {"label": "Parte I (Poder Executivo)", "pages": 5, "offset": 0, "file": "caderno-1.pdf"},
        {"label": "Parte I (Poder Executivo)", "pages": 37, "offset": 5, "file": "caderno-2.pdf"},
        {"label": "Parte IB - (Tribunal de Contas)", "pages": 2, "offset": 42, "file": "caderno-3.pdf"},
        {"label": "Parte II (Poder Legislativo)", "pages": 35, "offset": 44, "file": "caderno-4.pdf"},
    ]}
    blocks = engine.executive_blocks(info, tmp_path)
    assert doerj.org_names(blocks) == ["Controladoria Geral do Estado", "Secretaria de Estado de Educação"]
    secs = doerj.find_sections(blocks, "controladoria geral do estado")
    assert [(s.page_start, s.page_end) for s in secs] == [(6, 8)]
