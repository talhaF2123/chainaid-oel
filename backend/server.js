// ChainAid backend
// - serves the frontend from /public
// - reads campaign data straight from the contract (read only, no private key here)
// - exposes the indexed events as a small REST API

require("dotenv").config();
const path = require("path");
const express = require("express");
const cors = require("cors");
const { ethers } = require("ethers");
const abi = require("./abi.json");
const indexer = require("./indexer");

const PORT = process.env.PORT || 3000;
const RPC_URL = process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const ADDRESS = process.env.CONTRACT_ADDRESS;
const DEPLOY_BLOCK = Number(process.env.DEPLOY_BLOCK || 0);
const CHAIN_ID = Number(process.env.CHAIN_ID || 11155111);

if (!ADDRESS || !ethers.isAddress(ADDRESS)) {
  console.log("CONTRACT_ADDRESS missing or wrong in .env");
  process.exit(1);
}

const provider = new ethers.JsonRpcProvider(RPC_URL, CHAIN_ID, { staticNetwork: true });
const contract = new ethers.Contract(ADDRESS, abi, provider);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// small cache so a page refresh does not hit the RPC 20 times
let cache = { at: 0, list: [] };

async function readCampaigns() {
  if (Date.now() - cache.at < 10000) return cache.list;
  const count = Number(await contract.campaignCount());
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  const raw = await Promise.all(ids.map(id => contract.getCampaign(id)));
  const now = Math.floor(Date.now() / 1000);

  cache.list = raw.map((c, i) => {
    const raised = c.raised, goal = c.goal;
    let state = "active";
    if (c.withdrawn) state = "withdrawn";
    else if (raised >= goal) state = "funded";
    else if (Number(c.deadline) <= now) state = "failed";
    return {
      id: ids[i],
      owner: c.owner,
      title: c.title,
      description: c.description,
      goal: ethers.formatEther(goal),
      raised: ethers.formatEther(raised),
      percent: goal > 0n ? Math.min(100, Number((raised * 10000n) / goal) / 100) : 0,
      deadline: Number(c.deadline),
      donors: Number(c.donorCount),
      withdrawn: c.withdrawn,
      state
    };
  });
  cache.at = Date.now();
  return cache.list;
}

const eth = wei => ethers.formatEther(BigInt(wei));

app.get("/api/config", (req, res) => {
  res.json({ address: ADDRESS, chainId: CHAIN_ID, deployBlock: DEPLOY_BLOCK, abi });
});

app.get("/api/health", async (req, res) => {
  try {
    const block = await provider.getBlockNumber();
    res.json({ ok: true, chainBlock: block, indexer: indexer.status() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.shortMessage || e.message });
  }
});

app.get("/api/campaigns", async (req, res) => {
  try {
    if (req.query.fresh) cache.at = 0;   // the site asks for this right after a transaction
    res.json(await readCampaigns());
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message });
  }
});

app.get("/api/campaigns/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const c = (await readCampaigns()).find(x => x.id === id);
    if (!c) return res.status(404).json({ error: "No such campaign" });
    const history = indexer.events()
      .filter(e => e.id === id)
      .map(e => ({ ...e, amount: e.amount ? eth(e.amount) : undefined }));
    res.json({ ...c, history });
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message });
  }
});

// latest donations across all campaigns
app.get("/api/donations", (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 15, 100);
  const list = indexer.events()
    .filter(e => e.type === "DonationReceived")
    .slice(-limit)
    .reverse()
    .map(e => ({ ...e, amount: eth(e.amount) }));
  res.json(list);
});

// everything one wallet did
app.get("/api/donor/:addr", (req, res) => {
  const a = req.params.addr.toLowerCase();
  const list = indexer.events()
    .filter(e => e.from && e.from.toLowerCase() === a)
    .map(e => ({ ...e, amount: eth(e.amount) }));
  res.json(list);
});

app.get("/api/stats", async (req, res) => {
  try {
    const evs = indexer.events();
    const per = {};
    let gross = 0n, refunded = 0n;
    for (const e of evs) {
      if (e.type === "DonationReceived") {
        gross += BigInt(e.amount);
        per[e.from] = (per[e.from] || 0n) + BigInt(e.amount);
      }
      if (e.type === "Refunded") refunded += BigInt(e.amount);
    }
    const top = Object.entries(per)
      .sort((x, y) => (y[1] > x[1] ? 1 : -1))
      .slice(0, 5)
      .map(([addr, wei]) => ({ addr, total: eth(wei) }));

    const campaigns = await readCampaigns();
    res.json({
      campaigns: campaigns.length,
      active: campaigns.filter(c => c.state === "active").length,
      donations: evs.filter(e => e.type === "DonationReceived").length,
      donors: Object.keys(per).length,
      totalRaised: eth(gross),
      refunded: eth(refunded),
      contractBalance: ethers.formatEther(await provider.getBalance(ADDRESS)),
      top
    });
  } catch (e) {
    res.status(500).json({ error: e.shortMessage || e.message });
  }
});

app.listen(PORT, () => {
  console.log(`ChainAid backend on http://localhost:${PORT}`);
  console.log("contract", ADDRESS, "on chain", CHAIN_ID);
  indexer.start(provider, contract, DEPLOY_BLOCK);
});
