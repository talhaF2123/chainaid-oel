// ChainAid frontend
// Reads go through our backend (/api/...), writes go through MetaMask + ethers.js.

const SEPOLIA_HEX = "0xaa36a7";
const SCAN = "https://sepolia.etherscan.io";

let cfg = null;          // { address, chainId, abi }
let provider, signer, aid, me = null;
let campaigns = [];
let filter = "all";
let myGiven = {};        // campaign id -> wei I gave (only for ended ones)

const $ = id => document.getElementById(id);
const short = a => a ? a.slice(0, 6) + "..." + a.slice(-4) : "-";
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();

// campaign titles come from users, so never drop them into innerHTML raw
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function say(msg, kind, html) {
  const el = $("status");
  el.className = "status " + (kind || "");
  if (html) el.innerHTML = msg; else el.textContent = msg;
}

function errText(e) {
  if (e && e.code === "ACTION_REJECTED") return "You rejected the request in MetaMask.";
  return (e && (e.reason || e.shortMessage || (e.info && e.info.error && e.info.error.message) || e.message)) || String(e);
}

function timeLeft(deadline) {
  let s = deadline - Math.floor(Date.now() / 1000);
  if (s <= 0) return "ended";
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60);
  if (d) return d + "d " + h + "h left";
  if (h) return h + "h " + m + "m left";
  return m + "m " + (s % 60) + "s left";
}

function ago(ts) {
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  return new Date(ts * 1000).toLocaleDateString();
}

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error((await r.json()).error || r.statusText);
  return r.json();
}

/* ---------- loading data from the backend ---------- */

async function loadAll(fresh) {
  try {
    const [list, stats, feed, health] = await Promise.all([
      api("/api/campaigns" + (fresh ? "?fresh=1" : "")),
      api("/api/stats"),
      api("/api/donations?limit=12"),
      api("/api/health")
    ]);
    campaigns = list;
    $("sRaised").textContent = Number(stats.totalRaised).toFixed(4).replace(/\.?0+$/, "") || "0";
    $("sCampaigns").textContent = stats.campaigns;
    $("sDonors").textContent = stats.donors;
    $("sBalance").textContent = Number(stats.contractBalance).toFixed(4).replace(/\.?0+$/, "") || "0";
    $("syncBlock").textContent = health.indexer.lastBlock;

    $("feed").innerHTML = feed.length ? feed.map(d =>
      `<li><b>${d.amount} ETH</b> to #${d.id} from <span class="who">${short(d.from)}</span>
       ${d.note ? `<div class="note">"${esc(d.note)}"</div>` : ""}
       <small><a href="${SCAN}/tx/${d.tx}" target="_blank" rel="noopener">${ago(d.time)}</a></small></li>`
    ).join("") : '<li class="empty">Nothing yet.</li>';

    $("top").innerHTML = stats.top.length ? stats.top.map(t =>
      `<li><span class="mono">${short(t.addr)}</span><b>${t.total} ETH</b></li>`
    ).join("") : '<li class="empty">Nothing yet.</li>';

    if (me) await loadMine();
    render();
  } catch (e) {
    say("Could not load data from the backend: " + e.message, "err");
  }
}

async function loadMine() {
  const rows = await api("/api/donor/" + me);
  $("myBox").hidden = false;
  $("mine").innerHTML = rows.length ? rows.slice().reverse().map(r =>
    `<li>${r.type === "DonationReceived" ? "Gave" : r.type === "Refunded" ? "Refunded" : "Withdrew"}
     <b>${r.amount} ETH</b> on #${r.id} <small>${ago(r.time)}</small></li>`
  ).join("") : '<li class="empty">No activity from this wallet yet.</li>';

  // for ended campaigns, check on-chain how much I can take back
  myGiven = {};
  const ended = campaigns.filter(c => c.state === "failed");
  await Promise.all(ended.map(async c => {
    myGiven[c.id] = await aid.donations(c.id, me);
  }));
}

/* ---------- drawing the campaign cards ---------- */

function render() {
  let list = campaigns.slice().reverse();
  if (filter === "mine") list = list.filter(c => same(c.owner, me));
  else if (filter !== "all") list = list.filter(c => c.state === filter || (filter === "funded" && c.state === "withdrawn"));

  if (!list.length) {
    $("campaigns").innerHTML = '<p class="empty">No campaigns here yet.</p>';
    return;
  }

  // remember what the user was typing, the cards get rebuilt every refresh
  const typed = {};
  document.querySelectorAll(".give input").forEach(i => { if (i.value) typed[i.id] = i.value; });
  const focused = document.activeElement && document.activeElement.id;

  $("campaigns").innerHTML = list.map(c => {
    const mineC = same(c.owner, me);
    const labels = { active: "Active", funded: "Goal reached", failed: "Ended", withdrawn: "Paid out" };
    let actions = "";
    if (me && mineC && c.state === "funded") actions += `<button onclick="withdraw(${c.id})">Withdraw ${c.raised} ETH</button>`;
    if (me && c.state === "failed" && myGiven[c.id] > 0n)
      actions += `<button class="warn" onclick="refund(${c.id})">Refund my ${ethers.formatEther(myGiven[c.id])} ETH</button>`;

    const canGive = c.state === "active" || c.state === "funded";
    return `
    <article class="camp">
      <div class="head"><h4>#${c.id} ${esc(c.title)}</h4><span class="tag ${c.state}">${labels[c.state]}</span></div>
      <p>${esc(c.description || "")}</p>
      <div class="progress"><i style="width:${c.percent}%"></i></div>
      <div class="row"><span><b>${c.raised}</b> of ${c.goal} ETH</span><span>${c.percent}%</span></div>
      <div class="row"><span>${c.donors} donor(s)</span><span>${c.withdrawn ? "closed" : timeLeft(c.deadline)}</span></div>
      ${canGive && !c.withdrawn ? `
      <div class="give">
        <input id="amt${c.id}" type="number" step="0.001" min="0" placeholder="ETH">
        <input id="note${c.id}" maxlength="80" placeholder="Note (optional)">
        <button class="light" onclick="donate(${c.id})" ${me ? "" : "disabled"}>Donate</button>
      </div>` : ""}
      <div class="actions">${actions}</div>
      <div class="owner">Owner <span class="mono">${short(c.owner)}</span>${mineC ? " (you)" : ""}</div>
    </article>`;
  }).join("");

  for (const id in typed) if ($(id)) $(id).value = typed[id];
  if (focused && $(focused)) $(focused).focus();
}

/* ---------- wallet ---------- */

async function connect() {
  if (!window.ethereum) return say("MetaMask was not found in this browser.", "err");
  try {
    await window.ethereum.request({ method: "eth_requestAccounts" });
    let chain = await window.ethereum.request({ method: "eth_chainId" });
    if (chain !== SEPOLIA_HEX) {
      say("Asking MetaMask to switch to Sepolia...", "wait");
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
    }
    await setupWallet();
  } catch (e) {
    say("Connect failed: " + errText(e), "err");
  }
}

async function setupWallet() {
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  me = await signer.getAddress();
  const net = await provider.getNetwork();
  const ok = Number(net.chainId) === cfg.chainId;

  $("acctPill").textContent = short(me);
  $("acctPill").title = me;
  $("netName").textContent = ok ? "Sepolia" : "Wrong network";
  $("netDot").className = "dot " + (ok ? "ok" : "bad");
  $("btnConnect").textContent = "Connected";
  if (!ok) return say("Switch MetaMask to Sepolia to continue.", "err");

  aid = new ethers.Contract(cfg.address, cfg.abi, signer);
  $("btnCreate").disabled = false;

  const bal = await provider.getBalance(me);
  say(`Connected as ${me} (${Number(ethers.formatEther(bal)).toFixed(4)} SepoliaETH)`, "ok");

  // web3 event listeners: refresh the page data when the contract emits something
  aid.removeAllListeners();
  aid.on("DonationReceived", (id, donor, amount) => {
    if (!same(donor, me)) say(`New donation: ${ethers.formatEther(amount)} ETH to campaign #${id} from ${short(donor)}`, "ok");
    setTimeout(() => loadAll(true), 4000);
  });
  aid.on("CampaignCreated", () => setTimeout(() => loadAll(true), 4000));

  await loadAll(true);
}

/* ---------- transactions ---------- */

async function send(label, fn) {
  try {
    say(label + ": confirm it in MetaMask...", "wait");
    const tx = await fn();
    say(`${label}: sent <a href="${SCAN}/tx/${tx.hash}" target="_blank" rel="noopener">${short(tx.hash)}</a>, waiting for a block...`, "wait", true);
    const rc = await tx.wait();
    say(`${label} confirmed in block ${rc.blockNumber}. <a href="${SCAN}/tx/${tx.hash}" target="_blank" rel="noopener">View on Etherscan</a>`, "ok", true);
    // campaign numbers update right away, the indexer (feed, top donors) runs a few blocks behind
    setTimeout(() => loadAll(true), 3000);
    setTimeout(() => loadAll(true), 45000);
    return rc;
  } catch (e) {
    say(label + " failed: " + errText(e), "err");
  }
}

async function createCampaign(ev) {
  ev.preventDefault();
  const f = ev.target;
  const title = f.title.value.trim();
  const goal = f.goal.value;
  if (!title || !goal || Number(goal) <= 0) return say("Give the campaign a title and a goal above 0.", "err");
  const rc = await send("Create campaign", () =>
    aid.createCampaign(title, f.desc.value.trim(), ethers.parseEther(goal), Number(f.mins.value)));
  if (rc) f.reset();
}

async function donate(id) {
  const amt = $("amt" + id).value;
  if (!amt || Number(amt) <= 0) return say("Enter an amount in ETH first.", "err");
  const note = $("note" + id).value.trim();
  const rc = await send(`Donate ${amt} ETH to #${id}`, () => aid.donate(id, note, { value: ethers.parseEther(amt) }));
  if (rc) { $("amt" + id).value = ""; $("note" + id).value = ""; }
}

function withdraw(id) { return send(`Withdraw from #${id}`, () => aid.withdraw(id)); }
function refund(id)   { return send(`Refund from #${id}`, () => aid.refund(id)); }

/* ---------- start ---------- */

async function init() {
  cfg = await api("/api/config");
  $("contractLink").textContent = short(cfg.address);
  $("contractLink").href = SCAN + "/address/" + cfg.address;

  $("btnConnect").onclick = connect;
  $("createForm").onsubmit = createCampaign;
  $("filters").onclick = e => {
    if (e.target.tagName !== "BUTTON") return;
    filter = e.target.dataset.f;
    [...$("filters").children].forEach(b => b.classList.toggle("on", b === e.target));
    render();
  };

  if (window.ethereum) {
    window.ethereum.on("accountsChanged", () => setupWallet().catch(() => location.reload()));
    window.ethereum.on("chainChanged", () => location.reload());
    // reconnect quietly if the site was already allowed before
    const accts = await window.ethereum.request({ method: "eth_accounts" });
    if (accts.length) await setupWallet().catch(() => {});
  }

  await loadAll();
  setInterval(loadAll, 20000);
  setInterval(render, 1000 * 30);  // keeps the countdowns moving
}

init().catch(e => say("Startup error: " + e.message, "err"));
