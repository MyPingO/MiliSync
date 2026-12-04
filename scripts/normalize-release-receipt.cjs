const { readFileSync, writeFileSync } = require('node:fs');
const [sourcePath, destinationPath] = process.argv.slice(2);
if (!sourcePath || !destinationPath || process.argv.length !== 4) {
  throw new Error('Usage: node normalize-release-receipt.cjs INPUT OUTPUT');
}
const receipt = JSON.parse(readFileSync(sourcePath, 'utf8'));
if (receipt === null || typeof receipt !== 'object' || Array.isArray(receipt)) {
  throw new Error('Expected a release receipt object.');
}
writeFileSync(destinationPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
