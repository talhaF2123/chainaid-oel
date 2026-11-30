# ChainAid

Donation DApp for the CS-431L Blockchain Security open ended lab.

People open fundraising campaigns with a goal and a deadline. Donations go into the `ChainAid` contract on Sepolia. The owner can withdraw only after the goal is met. If the deadline passes first, each donor can call `refund` and get their own ETH back.

Contract on Sepolia: [`0xef68c10BDD9773C3Ce329221711217D4773Ba8A4`](https://sepolia.etherscan.io/address/0xef68c10BDD9773C3Ce329221711217D4773Ba8A4)

## Folders

- `contracts/ChainAid.sol` is the smart contract (Solidity ^0.8.20). It was compiled and deployed with Remix.
- `backend/` is a Node.js + Express server. It serves the website, reads campaigns from the contract with ethers.js, and indexes contract events into `data/db.json` for the donation feed, top donors and per-wallet history.
- `backend/public/` is the website (plain HTML, CSS and JS with ethers.js v6). Writes go through MetaMask.
- `tools/` has `test-contract.js` (22 checks on a local ganache chain), `local-chain.js` (local chain with sample data) and `shot.ps1` (screenshot helper).

## Run it locally

```
cd backend
copy .env.example .env      # then set CONTRACT_ADDRESS and DEPLOY_BLOCK
npm install
npm start
```

Open http://localhost:3000 in a browser that has MetaMask on Sepolia.

## API

| Route | What it returns |
| --- | --- |
| `GET /api/config` | contract address, chain id and ABI |
| `GET /api/health` | latest chain block and indexer status |
| `GET /api/campaigns` | all campaigns with state (active, funded, failed, withdrawn) |
| `GET /api/campaigns/:id` | one campaign and its event history |
| `GET /api/donations?limit=n` | latest donations |
| `GET /api/donor/:address` | everything one wallet did |
| `GET /api/stats` | totals and top 5 donors |

## Tests

```
cd tools
npm install
node test-contract.js
```
