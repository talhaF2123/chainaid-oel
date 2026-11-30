// Starts a local ganache node on :8545, deploys ChainAid and adds some sample data.
// Used only to try the backend + site before going to Sepolia.
// run: node local-chain.js

const fs = require("fs");
const path = require("path");
const solc = require("solc");
const ganache = require("ganache");
const { ethers } = require("ethers");

const src = fs.readFileSync(path.join(__dirname, "../contracts/ChainAid.sol"), "utf8");
const out = JSON.parse(solc.compile(JSON.stringify({
  language: "Solidity",
  sources: { "ChainAid.sol": { content: src } },
  settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } }
})));
const { abi, evm } = out.contracts["ChainAid.sol"].ChainAid;

const server = ganache.server({ logging: { quiet: true }, chain: { chainId: 1337 }, wallet: { totalAccounts: 5 } });

server.listen(8545, async () => {
  const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
  const s = await Promise.all([0, 1, 2, 3, 4].map(i => provider.getSigner(i)));
  const eth = ethers.parseEther;

  const aid = await new ethers.ContractFactory(abi, evm.bytecode.object, s[0]).deploy();
  await aid.waitForDeployment();

  const go = async p => (await p).wait();
  await go(aid.connect(s[1]).createCampaign("Flood relief Sindh", "Food packs and tents for families in Dadu", eth("3"), 10080));
  await go(aid.connect(s[2]).createCampaign("Library books", "Second hand books for a village school", eth("1"), 1440));
  await go(aid.connect(s[3]).createCampaign("Clean water filter", "One filter plant for a street", eth("5"), 1));
  await go(aid.connect(s[2]).donate(1, "stay strong", { value: eth("1.2") }));
  await go(aid.connect(s[3]).donate(1, "", { value: eth("0.4") }));
  await go(aid.connect(s[4]).donate(2, "for the kids", { value: eth("1") }));
  await go(aid.connect(s[4]).donate(3, "", { value: eth("0.3") }));

  console.log("local chain ready on http://127.0.0.1:8545 (chainId 1337)");
  console.log("CONTRACT_ADDRESS=" + aid.target);
});
