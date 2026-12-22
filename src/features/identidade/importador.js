// Importador de pessoas históricas (CopaFácil) — pronto para o
// dataset da extração futura; nenhum dado real embutido.
//
// Formato (JSON):
// {
//   "fonte": "copafacil",
//   "pessoas": [{
//     "chave": "identificador-estavel-na-fonte",   // obrigatório, idempotência
//     "nomeExibicao": "Nome da época",
//     "aliases": [{ "nome": "nick", "fonte": "Torneio 3ª", "periodo": "2024" }],
//     "historico": [{
//       "chave": "edicao-3-dupla-1", "edicao": "Torneio Ômega Ω - 3ª Edição",
//       "dataEdicao": "2024-06-21", "colocacao": 1, "equipe": "Dupla X",
//       "estatisticas": { "gols": 8, "assistencias": 3, "wo": false }
//     }]
//   }]
// }
// Idempotente: pessoa localizada pelo vínculo copafacil=chave;
// histórico por chaveImportacao fonte:chavePessoa:chaveItem.
// Pessoa nasce "historica" aguardando vínculo, sem usuário falso.
// Reimportar atualiza aliases/histórico, nunca duplica.
const { gerarPessoaId } = require('./service');

function validarDataset(d) {
  const erros = [];
  if (!d || typeof d !== 'object') return ['dataset não é objeto'];
  if (!d.fonte) erros.push('fonte ausente');
  if (!Array.isArray(d.pessoas)) erros.push('pessoas não é lista');
  (d.pessoas || []).forEach((p, i) => {
    if (!p.chave) erros.push(`pessoas[${i}].chave ausente`);
    if (!p.nomeExibicao) erros.push(`pessoas[${i}].nomeExibicao ausente`);
    (p.historico || []).forEach((h, j) => { if (!h.chave) erros.push(`pessoas[${i}].historico[${j}].chave ausente`); });
  });
  return erros;
}

async function importarHistoricas({ guildId, dataset }, modelos) {
  const erros = validarDataset(dataset);
  if (erros.length) return { ok: false, erros };
  const fonte = String(dataset.fonte);
  let criadas = 0; let existentes = 0; let itens = 0;
  for (const entrada of dataset.pessoas) {
    const chave = String(entrada.chave);
    let vinculo = await modelos.Vinculo.findOne({ guildId, provedor: 'copafacil', idExterno: `${fonte}:${chave}` }).lean();
    let pessoaId;
    if (vinculo) { pessoaId = vinculo.pessoaId; existentes += 1; } else {
      pessoaId = gerarPessoaId();
      await modelos.Pessoa.create({
        guildId, pessoaId, nomeExibicao: entrada.nomeExibicao,
        status: 'historica', aliases: entrada.aliases || []
      });
      await modelos.Vinculo.create({
        guildId, pessoaId, provedor: 'copafacil', idExterno: `${fonte}:${chave}`,
        principal: false, status: 'secundaria', metodoVerificacao: 'importacao-historica'
      });
      criadas += 1;
    }
    for (const h of entrada.historico || []) {
      const chaveImportacao = `${fonte}:${chave}:${h.chave}`;
      const ja = await modelos.Historico.findOne({ chaveImportacao }).lean();
      const dados = {
        guildId, pessoaId, fonte, chaveImportacao,
        edicao: h.edicao || null, dataEdicao: h.dataEdicao || null,
        colocacao: h.colocacao ?? null, equipe: h.equipe || null,
        estatisticas: h.estatisticas || {}
      };
      if (ja) { if (modelos.Historico.updateOne) await modelos.Historico.updateOne({ chaveImportacao }, { $set: dados }); }
      else await modelos.Historico.create(dados);
      itens += 1;
    }
  }
  return { ok: true, criadas, existentes, itensHistorico: itens };
}
module.exports = { validarDataset, importarHistoricas };
