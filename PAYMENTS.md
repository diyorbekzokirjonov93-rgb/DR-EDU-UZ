# Payments

Payments are not part of Phase 1. No plan is sold or payment accepted. The specification lists future Payme, Uzcard, Humo, and international-provider adapters. Before implementation, use official server-side provider APIs, signature verification, idempotent event handling, a transaction ledger, and explicit user consent for renewals. Never collect/store PAN or CVV. Sandbox credentials and verified callback replay tests are required before calling a payment integration complete.
