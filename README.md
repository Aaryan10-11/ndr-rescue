# NDR Rescue

Chat agent that rescues failed COD deliveries for Dellivery. Work in progress.

- [Discovery note](docs/discovery.md)
- [TMS behaviour we verified](docs/tms-findings.md)

## Run the checks

Needs Node 22+. Copy `.env.example` to `.env` and add a sandbox key.

    npm install
    npm run typecheck
    npm test
    npm run check:tms

`check:tms` creates throwaway NDRs in the sandbox and writes to them.
