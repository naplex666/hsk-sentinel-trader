/** Refresh data/hsk-90d-hourly.json from CoinGecko. Usage: npm run fetch-prices */
import { fetchCoinGeckoHsk } from "../src/chain/priceFeed.js";

const outPath = new URL("../../data/hsk-90d-hourly.json", import.meta.url).pathname;
const points = await fetchCoinGeckoHsk(90, outPath);
console.log(`saved ${points.length} hourly closes to data/hsk-90d-hourly.json`);
console.log(`range ${new Date(points[0].t).toISOString()} -> ${new Date(points[points.length - 1].t).toISOString()}`);
console.log(`min $${Math.min(...points.map((p) => p.close)).toFixed(4)} max $${Math.max(...points.map((p) => p.close)).toFixed(4)}`);
