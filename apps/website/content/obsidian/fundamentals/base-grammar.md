---
title: "Base grammar"
date: "2025-01-01"
author: ""
published: true
---

New vaults start with these four node types and four relationships.

### Nodes

- QUE - Question
- CLM - Claim
- EVD - Evidence
- Source

### Relations

- Evidence → informs → Question
- Evidence → supports → Claim
- Evidence → opposes → Claim
- Evidence → derived from → Source

Motivation for this base grammar is described in this [article](https://oasislab.pubpub.org/pub/54t0y9mk/release/3).

This base grammar may be most useful for projects that interact with empirical evidence where you want to clearly distinguish between theory and evidence, and retain provenance to the source citations if you want to get more context.
