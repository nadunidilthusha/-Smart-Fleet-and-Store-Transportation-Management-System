import dns from "node:dns";

dns.setServers(["8.8.8.8", "8.8.4.4"]);

import { connectDB, disconnectDB } from "../config/db.js";
import logger from "../utils/logger.js";
import { seedDrivers } from "./drivers.js";
import { seedStoreUsers } from "./storeUsers.js";

// Run with: npm run seed
// Each team member adds their own sample data here (users, stores, items, vehicles ...).
// Keep it safe to run more than once.
async function seed() {
  await connectDB();

  // TODO: await seedUsers();
  // TODO: await seedStores();
  // TODO: await seedItems();
  // TODO: await seedVehicles();
  await seedStoreUsers(); // sample stores and Store Web accounts for the store login
  await seedDrivers(); // sample driver users used by transport operations

  logger.info("Seed finished.");
  await disconnectDB();
}

seed().catch((err) => {
  logger.error("Seed failed:", err.message);
  process.exit(1);
});
