// Compiles ChainAid.sol and runs it through the main cases on a local ganache chain.
// Also writes the ABI into backend/abi.json so the server and the site use the same one.
// run: node test-contract.js

const fs = require("fs");
const path = require("path");
const solc = require("solc");
const ganache = require("ganache");
const { ethers } = require("ethers");

const src = fs.readFileSync(path.join(__dirname, "../contracts/ChainAid.sol"), "utf8");

const input = {
  language: "Solidity",
  sources: { "ChainAid.sol": { content: src } },
  settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } }
};

const out = JSON.parse(solc.compile(JSON.stringify(input)));
if (out.errors) {
  out.errors.forEach(e => console.log(e.formattedMessage));
  if (out.errors.some(e => e.severity === "error")) process.exit(1);
}
const { abi, evm } = out.contracts["ChainAid.sol"].ChainAid;
fs.writeFileSync(path.join(__dirname, "../backend/abi.json"), JSON.stringify(abi, null, 2));
console.log("compiled OK, bytecode size:", evm.bytecode.object.length / 2, "bytes\n");

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log("  PASS ", name); }
  else { failed++; console.log("  FAIL ", name); }
}
async function reverts(name, call, msg) {
  // staticCall runs the function without mining, so the revert string comes back cleanly
  try { await call(); check(name, false); }
  catch (e) {
    // ganache puts the revert string in different places depending on the call
    const text = [e.reason, e.shortMessage, e.message, e.info && e.info.error && e.info.error.message].join(" ");
    check(name + "  -> \"" + msg + "\"", text.includes(msg));
    if (!text.includes(msg)) console.log("        got:", text.slice(0, 200));
  }
}

(async () => {
  const chain = ganache.provider({ logging: { quiet: true }, wallet: { totalAccounts: 4 } });
  const provider = new ethers.BrowserProvider(chain);
  const [admin, alice, bob, carol] = await Promise.all([0, 1, 2, 3].map(i => provider.getSigner(i)));
  const eth = ethers.parseEther;

  const factory = new ethers.ContractFactory(abi, evm.bytecode.object, admin);
  const aid = await factory.deploy();
  await aid.waitForDeployment();
  console.log("deployed at", await aid.getAddress());

  console.log("\n1) creating campaigns");
  await (await aid.connect(alice).createCampaign("Flood relief", "Food and tents", eth("2"), 60)).wait();
  await (await aid.connect(bob).createCampaign("School books", "Books for 30 kids", eth("5"), 10)).wait();
  check("campaignCount is 2", (await aid.campaignCount()) === 2n);
  check("owner of #1 is alice", (await aid.getCampaign(1)).owner === alice.address);
  await reverts("empty title rejected", () => aid.createCampaign.staticCall("", "x", 1, 10), "Title is empty");
  await reverts("zero goal rejected", () => aid.createCampaign.staticCall("a", "x", 0, 10), "Goal must be above zero");

  console.log("\n2) donations");
  await (await aid.connect(bob).donate(1, "stay strong", { value: eth("1") })).wait();
  await (await aid.connect(carol).donate(1, "", { value: eth("0.5") })).wait();
  await (await aid.connect(carol).donate(1, "one more", { value: eth("0.5") })).wait();
  let c1 = await aid.getCampaign(1);
  check("raised on #1 is 2 ETH", c1.raised === eth("2"));
  check("donorCount counts carol once", c1.donorCount === 2n);
  check("carol's total is 1 ETH", (await aid.donations(1, carol.address)) === eth("1"));
  await reverts("zero donation rejected", () => aid.donate.staticCall(1, "", { value: 0 }), "Send some ETH");
  await reverts("bad id rejected", () => aid.donate.staticCall(9, "", { value: 1 }), "No such campaign");
  await reverts("plain transfer rejected", () => admin.call({ to: aid.target, value: 1 }), "Use donate()");

  console.log("\n3) withdraw");
  await reverts("non-owner cannot withdraw", () => aid.connect(bob).withdraw.staticCall(1), "Only campaign owner");
  const before = await provider.getBalance(alice.address);
  const wrc = await (await aid.connect(alice).withdraw(1, { gasLimit: 200000 })).wait();
  const after = await provider.getBalance(alice.address);
  check("alice got about 2 ETH", after - before > eth("1.99"));
  await reverts("second withdraw blocked", () => aid.connect(alice).withdraw.staticCall(1), "Already withdrawn");
  await reverts("donate after withdraw blocked", () => aid.donate.staticCall(1, "", { value: 1 }), "Funds already withdrawn");

  console.log("\n4) refund when goal is missed");
  await (await aid.connect(carol).donate(2, "good luck", { value: eth("1") })).wait();
  await reverts("refund before deadline blocked", () => aid.connect(carol).refund.staticCall(2), "Campaign still running");
  await reverts("owner cannot withdraw below goal", () => aid.connect(bob).withdraw.staticCall(2), "Goal not reached yet");
  await provider.send("evm_increaseTime", [11 * 60]);
  await provider.send("evm_mine", []);
  await reverts("donate after deadline blocked", () => aid.donate.staticCall(2, "", { value: 1 }), "Campaign has ended");
  await (await aid.connect(carol).refund(2, { gasLimit: 200000 })).wait();
  check("carol's balance on #2 reset to 0", (await aid.donations(2, carol.address)) === 0n);
  await reverts("double refund blocked", () => aid.connect(carol).refund.staticCall(2), "Nothing to refund");
  check("contract balance is 0", (await provider.getBalance(await aid.getAddress())) === 0n);

  console.log("\n5) events");
  const logs = await aid.queryFilter(aid.filters.DonationReceived());
  check("4 DonationReceived events", logs.length === 4);
  check("note stored in event", logs[0].args.note === "stay strong");

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();


