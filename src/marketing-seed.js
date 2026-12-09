function createSeedTemplates() {
  return require('./marketing-library').getAllTemplates();
}

module.exports = { createSeedTemplates };
