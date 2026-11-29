import User from "../modules/users/users.model.js";
import Store from "../modules/stores/stores.model.js";
import { ROLES } from "../config/constants.js";
import logger from "../utils/logger.js";

const DRIVER_USERS = [
  { name: "Sampath Gunawardena", email: "driver.sampath@fleetline.store", employeeId: "DRV-EMP-1001", storeCode: "STR-001" },
  { name: "Harsha Wijesinghe", email: "driver.harsha@fleetline.store", employeeId: "DRV-EMP-1002", storeCode: "STR-001" },
  { name: "Tharuka Rajapaksha", email: "driver.tharuka@fleetline.store", employeeId: "DRV-EMP-1003", storeCode: "STR-002" },
  { name: "Ravindu Senanayake", email: "driver.ravindu@fleetline.store", employeeId: "DRV-EMP-1004", storeCode: "STR-002" },
  { name: "Isuru Hettiarachchi", email: "driver.isuru@fleetline.store", employeeId: "DRV-EMP-1005", storeCode: "STR-003" },
  { name: "Dinesh Karunaratne", email: "driver.dinesh@fleetline.store", employeeId: "DRV-EMP-1006", storeCode: "STR-003" },
  { name: "Nuwan Madushanka", email: "driver.nuwan@fleetline.store", employeeId: "DRV-EMP-1007", storeCode: "STR-001" },
  { name: "Pasindu Kithsiri", email: "driver.pasindu@fleetline.store", employeeId: "DRV-EMP-1008", storeCode: "STR-002" },
  { name: "Amila Weerasinghe", email: "driver.amila@fleetline.store", employeeId: "DRV-EMP-1009", storeCode: "STR-003" },
  { name: "Sanjula Ekanayake", email: "driver.sanjula@fleetline.store", employeeId: "DRV-EMP-1010", storeCode: "STR-001" },
];

export async function seedDrivers() {
  for (const record of DRIVER_USERS) {
    if (await User.exists({ $or: [{ email: record.email }, { employeeId: record.employeeId }] })) continue;
    const store = await Store.findOne({ code: record.storeCode }).select("_id");
    if (!store) continue;
    await User.create({
      name: record.name,
      email: record.email,
      employeeId: record.employeeId,
      role: ROLES.DRIVER,
      passwordHash: "Store@123",
      store: store._id,
      status: "Active",
    });
    logger.info(`Seeded driver user ${record.email}`);
  }
}
