// Reads ChainAid events from Sepolia and keeps a small copy in data/db.json.
// The site uses this for the donation feed, donor history and leaderboard,
// because asking the chain for all logs on every page load is slow.

const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const DB_FILE = path.join(__dirname, "data", "db.json");
const STEP = 2000;          // blocks per getLogs call (public RPCs limit the range)
const EVERY = 15 * 1000;    // poll interval

let db = { lastBlock: 0, events: [] };
let contract, provider;
let busy = false;
let lastError = null;

function load(startBlock) {
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch (e) {
    db = { lastBlock: startBlock - 1, events: [] };
  }
  // if the contract address changed, start over
  if (db.contract && db.contract !== contract.target) {
    db = { lastBlock: startBlock - 1, events: [] };
  }
  db.contract = contract.target;
}

function save() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1));
}

const blockTimes = {};
async function timeOf(blockNumber) {
  if (!blockTimes[blockNumber]) {
    const b = await provider.getBlock(blockNumber);
    blockTimes[blockNumber] = b.timestamp;
  }
  return blockTimes[blockNumber];
}

function toRow(log, ts) {
  const a = log.args;
  const row = {
    type: log.fragment.name,
    id: Number(a.id),
    tx: log.transactionHash,
    block: log.blockNumber,
    time: ts
  };
  if (row.type === "CampaignCreated") {
    row.owner = a.owner; row.title = a.title; row.goal = a.goal.toString(); row.deadline = Number(a.deadline);
  } else if (row.type === "DonationReceived") {
    row.from = a.donor; row.amount = a.amount.toString(); row.note = a.note;
  } else if (row.type === "FundsWithdrawn") {
    row.from = a.owner; row.amount = a.amount.toString();
  } else if (row.type === "Refunded") {
    row.from = a.donor; row.amount = a.amount.toString();
  }
  return row;
}

async function sync() {
  if (busy) return;
  busy = true;
  try {
    // stay a few blocks behind the head: public RPCs sit behind a load balancer and
    // another node may not have the newest block yet ("range extends beyond head")
    const latest = (await provider.getBlockNumber()) - 3;
    while (db.lastBlock < latest) {
      const from = db.lastBlock + 1;
      const to = Math.min(from + STEP - 1, latest);
      const logs = await contract.queryFilter("*", from, to);
      for (const log of logs) {
        if (!log.fragment) continue;   // not one of our events
        if (db.events.some(e => e.tx === log.transactionHash && e.type === log.fragment.name)) continue;
        db.events.push(toRow(log, await timeOf(log.blockNumber)));
        console.log("[indexer]", log.fragment.name, "in block", log.blockNumber);
      }
      db.lastBlock = to;
      save();
    }
    lastError = null;
  } catch (e) {
    lastError = e.shortMessage || e.message;
    console.log("[indexer] sync failed:", lastError);
  }
  busy = false;
}

function start(_provider, _contract, deployBlock) {
  provider = _provider;
  contract = _contract;
  load(deployBlock);
  console.log("[indexer] starting from block", db.lastBlock + 1);
  sync();
  setInterval(sync, EVERY);
}

function status() {
  return { lastBlock: db.lastBlock, events: db.events.length, error: lastError };
}

function events() {
  return db.events;
}

module.exports = { start, sync, status, events };
