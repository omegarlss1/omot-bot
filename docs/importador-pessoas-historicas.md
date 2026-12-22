# Importador de pessoas históricas (CopaFácil)

Pronto para o dataset da extração; sem dado real. Formato JSON simples,
idempotente (reimportar não duplica):

```json
{
  "fonte": "copafacil",
  "pessoas": [{
    "chave": "chave-estavel-na-fonte",
    "nomeExibicao": "Nome da época",
    "aliases": [{ "nome": "nick", "fonte": "Torneio 3ª", "periodo": "2024" }],
    "historico": [{
      "chave": "edicao-3", "edicao": "Torneio Ômega Ω - 3ª Edição",
      "dataEdicao": "2024-06-21", "colocacao": 1, "equipe": "Dupla X",
      "estatisticas": { "gols": 8, "wo": false }
    }]
  }]
}
```

Regras: pessoa nasce `historica` aguardando vínculo, sem usuário falso;
aliases guardam fonte/período; W.O. vai em `estatisticas.wo` quando a
extração capturar; ranking histórico não é exibido a membros nesta etapa.
Exemplo fictício de teste em `tests/fixtures/pessoas-historicas-exemplo.json`.
