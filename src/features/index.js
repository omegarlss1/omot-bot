const { InteractionRegistry } = require('../interactions/registry');
const calls = require('./calls/interactions');
const perfil = require('./perfil/interactions');
const lfg = require('./lfg/interactions');
const avaliacao = require('./avaliacao/interactions');
const hub = require('./hub/interactions');
const campeonato = require('./campeonato/interactions');
const conquistas = require('./conquistas/interactions');
const jornada = require('./jornada/interactions');
const rankings = require('./rankings/interactions');
const denuncias = require('./denuncias/interactions');
const lgpd = require('./lgpd/interactions');
const identidade = require('./identidade/interactions');
const arte = require('./arte/interactions');

function createFeatureRegistry() {
  const registry = new InteractionRegistry();
  perfil.register(registry);
  lfg.register(registry);
  calls.register(registry);
  avaliacao.register(registry);
  hub.register(registry);
  campeonato.register(registry);
  conquistas.register(registry);
  jornada.register(registry);
  rankings.register(registry);
  denuncias.register(registry);
  lgpd.register(registry);
  identidade.register(registry);
  arte.register(registry);
  return registry;
}

module.exports = { createFeatureRegistry };
