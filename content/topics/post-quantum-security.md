# Post Quantum Security
ID: post-quantum-security
Curator: Bitcoin Watch editors

How can Bitcoin transition to post-quantum security?

Follow proposals and primary sources about Bitcoin's transition to post-quantum security. Start with the upgrade design, then compare the migration approaches. Inclusion records a reading recommendation, not an endorsement or a claim of consensus.

## cryptography-upgrade
[Design for a Bitcoin cryptography upgrade](https://delvingbitcoin.org/t/design-for-a-bitcoin-cryptography-upgrade/3338)
Attribution: AntoineP and Delving Bitcoin discussion participants
Importer: discourse
Date: 2026-12-07

Begin with this proposed upgrade design to frame the cryptographic transition and its open questions.

## commit-reveal
[Commit-Reveal for PQ Migration](https://delvingbitcoin.org/t/commit-reveal-for-pq-migration/2419)
Attribution: JeremyRubin and Delving Bitcoin discussion participants
Importer: discourse
Date: 2026-04-15

Compare this separate migration proposal with the upgrade design. Keep the discussion's identity as later replies connect it to related work.

## commit-delay-reveal
[Commit-Delay-Reveal — Lightweight PQ](https://groups.google.com/g/bitcoindev/c/252W5Cz6B6o/m/cl8Ng_3SCAAJ)
Attribution: Bitcoin Development mailing-list contributors
Importer: mail

Read the submitted message for another migration approach. This permalink is retained independently of archive aliases until the message identities are verified.

## tadge-dryja-post
[Post Quantum Recovery Framework](https://delvingbitcoin.org/t/post-quantum-recovery-framework/3099)
Attribution: Tadge Dryja (adiabat)
Importer: discourse
Date: 2026-11-20

Read Dryja's recovery framework alongside the migration proposals and follow its revisions and discussion on Delving Bitcoin.

## fireblocks-pqb-announcement
[Introducing Post-Quantum Bitcoin (PQB)](https://www.fireblocks.com/blog/post-quantum-bitcoin-pqb-launch)
Attribution: Oren Yomtov, Fireblocks
Date: 2026-12-01

Compare Fireblocks’ hash-based transaction design under current Bitcoin consensus rules with proposals that require a protocol upgrade. The announcement also explains why ordinary relay policy requires direct miner submission.

## fireblocks-pqb-repository
[Fireblocks PQB repository](https://github.com/fireblocks-labs/pqb)
Attribution: Fireblocks Labs and PQB contributors
Importer: github

Follow changes to the reference implementation and whitepaper through the repository’s default-branch commits.

## espresso-pqsb
[Espresso Systems’ SegWit PQSB](https://quantum.espressosys.com/bitcoin/)
Attribution: Espresso Systems

Read Espresso’s walkthrough of its Practical Quantum Safe Bitcoin construction for SegWit. Compare its use of existing Bitcoin Script rules with Fireblocks’ approach.

## espresso-pqsb-repository
[Espresso Systems PQSB repository](https://github.com/EspressoSystems/PQSB)
Attribution: Espresso Systems and PQSB contributors
Importer: github

Follow changes to the research paper, implementation, benchmarks and Lean formalization through the repository’s default-branch commits.

## espresso-pqsb-explorer
[PQSB Explorer](https://quantum.espressosys.com/)
Attribution: Espresso Systems

Inspect the explorer’s indexed PQSB transactions on Bitcoin mainnet. It counts deposits into P2WSH locks once they are spent. These counts describe observed transactions and cannot identify distinct users or establish wallet support.

## pqc-rocks
[pqc.rocks — Post-Quantum Cryptography for Bitcoin](https://pqc.rocks/)

Compare candidate post-quantum signature schemes and the tradeoffs in key sizes, signing and verification performance.

## x-article-candidate
[X article candidate 2128649777311064065](https://x.com/i/articles/2128649777311064065)
Status: draft

The candidate is identified by its article ID. Its editor route is not a public source; supply and review a public permalink before changing its status.
