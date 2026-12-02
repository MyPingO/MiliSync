const roundConstants = Object.freeze([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotateWordRight(word: number, bitCount: number): number {
  return (word >>> bitCount) | (word << (32 - bitCount));
}

/** SHA-256 byte fingerprints following https://doi.org/10.6028/NIST.FIPS.180-4. */
export function sha256Fingerprint(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("Fingerprint input must be a Uint8Array");
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const paddedBytes = new Uint8Array(paddedLength);
  paddedBytes.set(bytes);
  paddedBytes[bytes.length] = 0x80;
  const paddedView = new DataView(paddedBytes.buffer);
  paddedView.setBigUint64(paddedLength - 8, BigInt(bytes.length) * 8n, false);
  const hashWords = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const messageWords = new Uint32Array(64);

  for (let blockOffset = 0; blockOffset < paddedLength; blockOffset += 64) {
    for (let wordIndex = 0; wordIndex < 16; wordIndex += 1) {
      messageWords[wordIndex] = paddedView.getUint32(blockOffset + wordIndex * 4, false);
    }
    for (let wordIndex = 16; wordIndex < 64; wordIndex += 1) {
      const wordFifteenEarlier = messageWords[wordIndex - 15]!;
      const wordTwoEarlier = messageWords[wordIndex - 2]!;
      const firstScheduleMix = rotateWordRight(wordFifteenEarlier, 7) ^ rotateWordRight(wordFifteenEarlier, 18) ^ (wordFifteenEarlier >>> 3);
      const secondScheduleMix = rotateWordRight(wordTwoEarlier, 17) ^ rotateWordRight(wordTwoEarlier, 19) ^ (wordTwoEarlier >>> 10);
      messageWords[wordIndex] = (messageWords[wordIndex - 16]! + firstScheduleMix + messageWords[wordIndex - 7]! + secondScheduleMix) >>> 0;
    }

    let firstWord = hashWords[0]!;
    let secondWord = hashWords[1]!;
    let thirdWord = hashWords[2]!;
    let fourthWord = hashWords[3]!;
    let fifthWord = hashWords[4]!;
    let sixthWord = hashWords[5]!;
    let seventhWord = hashWords[6]!;
    let eighthWord = hashWords[7]!;

    for (let roundIndex = 0; roundIndex < 64; roundIndex += 1) {
      const fifthWordMix = rotateWordRight(fifthWord, 6) ^ rotateWordRight(fifthWord, 11) ^ rotateWordRight(fifthWord, 25);
      const selectedBits = (fifthWord & sixthWord) ^ (~fifthWord & seventhWord);
      const firstRoundSum = (eighthWord + fifthWordMix + selectedBits + roundConstants[roundIndex]! + messageWords[roundIndex]!) >>> 0;
      const firstWordMix = rotateWordRight(firstWord, 2) ^ rotateWordRight(firstWord, 13) ^ rotateWordRight(firstWord, 22);
      const majorityBits = (firstWord & secondWord) ^ (firstWord & thirdWord) ^ (secondWord & thirdWord);
      const secondRoundSum = (firstWordMix + majorityBits) >>> 0;
      eighthWord = seventhWord;
      seventhWord = sixthWord;
      sixthWord = fifthWord;
      fifthWord = (fourthWord + firstRoundSum) >>> 0;
      fourthWord = thirdWord;
      thirdWord = secondWord;
      secondWord = firstWord;
      firstWord = (firstRoundSum + secondRoundSum) >>> 0;
    }

    hashWords[0] = (hashWords[0]! + firstWord) >>> 0;
    hashWords[1] = (hashWords[1]! + secondWord) >>> 0;
    hashWords[2] = (hashWords[2]! + thirdWord) >>> 0;
    hashWords[3] = (hashWords[3]! + fourthWord) >>> 0;
    hashWords[4] = (hashWords[4]! + fifthWord) >>> 0;
    hashWords[5] = (hashWords[5]! + sixthWord) >>> 0;
    hashWords[6] = (hashWords[6]! + seventhWord) >>> 0;
    hashWords[7] = (hashWords[7]! + eighthWord) >>> 0;
  }
  return Array.from(hashWords, word => word.toString(16).padStart(8, "0")).join("");
}
