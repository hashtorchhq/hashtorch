require("@nomicfoundation/hardhat-chai-matchers");
require("@nomicfoundation/hardhat-ethers");
const fs = require("node:fs");
const os = require("node:os");
const networks = { hardhat: { blockGasLimit: 120_000_000, mining: { auto: true, interval: 2000 } }, localhost: { url: "http://127.0.0.1:8547" } };
// Robinhood Chain mainnet. The deployer key lives outside the repo and is never printed.
const mainKey = process.env.KANARI_MAINNET_KEY || os.homedir() + "/.kanari-mainnet/deployer.key";
if (fs.existsSync(mainKey)) networks.rhmain = { url: "https://rpc.mainnet.chain.robinhood.com", chainId: 4663, accounts: [fs.readFileSync(mainKey, "utf8").trim()] };
module.exports = { solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true } }, networks, mocha: { timeout: 600000 } };
