/**
 * Raw-string transform for Jest — mirrors webpack `asset/source` for .worker.js files.
 */
module.exports = {
  process(sourceText) {
    return { code: `module.exports = ${JSON.stringify(sourceText)};` };
  },
};
