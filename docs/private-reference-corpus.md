# Private reference corpus

The owner-provided complete game and nine related GIA exports are retained in the private **MyPingO/Miliastra-Scene-Editor-Tool** repository. Future work should retrieve this collection there instead of asking the owner to upload the same files again.

- [Private reference index](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/tree/develop/references/milisync/2026-12-02)
- [Pinned archive commit](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/commit/3f8bd9ce6ecff984615768c0e084da6e7feedee5)
- [Exact original filenames, purposes and checksums](https://github.com/MyPingO/Miliastra-Scene-Editor-Tool/blob/3f8bd9ce6ecff984615768c0e084da6e7feedee5/references/milisync/2026-12-02/manifest.json)

The index covers **ten unique files**. An identical duplicate upload is recorded as a filename alias. Eight originals remain at their existing immutable reference paths. Two additional files are retained in the indexed folder; the complete save is stored in a lossless ZIP. The private manifest checks both archive bytes and the extracted original, including SHA-256, length and Git blob identity.

## Retrieve for local development

Use the owner's authorized access to the private repository and check out the pinned commit or a later `develop` revision that retains the index. Keep that checkout and any extracted originals outside this public MiliSync checkout.

From the private repository root:

```sh
python references/milisync/2026-12-02/verify.py
python references/milisync/2026-12-02/verify.py --extract-to /private/milisync-corpus
```

The first command verifies every source. The second recovers the original filenames into a separate private folder after verification. A different existing destination file is never overwritten. Replace the example destination with an appropriate local folder on Windows.

When using GitHub tools instead of a local checkout, begin with the private README and manifest. Use their exact repository paths and blob hashes. Access failure is not evidence that the corpus is missing. Do not copy credentials or bypass repository permissions.

## Public/private boundary

MiliSync may contain retrieval instructions, artificial fixtures, source provenance, and aggregate verification receipts. Original saves, extracted resources, decoded scripts, object names, object identities and modified private projects must not be committed here or published in releases or hosted app source.

Read [the production corpus audit](private-corpus-audit.md) for the executed scope. Byte-preserving local regression does not establish official-editor import or full resource/dependency closure. The original and revised map packages have different scope; their private notes must be retained when testing replacement or migration.
