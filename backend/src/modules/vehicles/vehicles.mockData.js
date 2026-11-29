// Static Drivers used by the Vehicles module until a real Drivers API exists.
// To go live, replace the two exported functions below with database lookups; nothing else needs to change.
// Hubs are no longer mocked: vehicles.service reads them from the Stores collection.

// Driver availability: only "Available" drivers can be assigned to a vehicle.
// "On Trip" is not stored here: vehicles.service derives it from active trips (see trips.service getBusyDriverIds).
export const MOCK_DRIVERS = [
  { id: "DRV-042", name: "Kamal Perera", contact: "+94 77 123 4501", licenseNumber: "B1234567", status: "Available" },
  { id: "DRV-018", name: "Nimal Fernando", contact: "+94 71 234 5602", licenseNumber: "B2345678", status: "Available" },
  { id: "DRV-027", name: "Sajith Silva", contact: "+94 76 345 6703", licenseNumber: "B3456789", status: "Available" },
  { id: "DRV-033", name: "Ruwan Dias", contact: "+94 70 456 7804", licenseNumber: "B4567890", status: "Available" },
  { id: "DRV-051", name: "Priyantha Jayasuriya", contact: "+94 75 567 8905", licenseNumber: "B5678901", status: "Available" },
  { id: "DRV-064", name: "Chaminda Bandara", contact: "+94 78 678 9006", licenseNumber: "B6789012", status: "Available" },
  { id: "DRV-072", name: "Lasith Wickramasinghe", contact: "+94 77 789 0107", licenseNumber: "B7890123", status: "On Leave" },
  { id: "DRV-085", name: "Anura Pathirana", contact: "+94 71 890 1208", licenseNumber: "B8901234", status: "Available" },
  { id: "DRV-091", name: "Sampath Gunawardena", contact: "+94 75 901 2309", licenseNumber: "B9012345", status: "Available" },
  { id: "DRV-094", name: "Harsha Wijesinghe", contact: "+94 76 234 1184", licenseNumber: "B9123456", status: "Available" },
  { id: "DRV-097", name: "Tharuka Rajapaksha", contact: "+94 77 345 7721", licenseNumber: "B9234567", status: "Available" },
  { id: "DRV-102", name: "Ravindu Senanayake", contact: "+94 70 998 3412", licenseNumber: "B9345678", status: "Available" },
  { id: "DRV-108", name: "Isuru Hettiarachchi", contact: "+94 71 404 8805", licenseNumber: "B9456789", status: "Available" },
  { id: "DRV-113", name: "Dinesh Karunaratne", contact: "+94 78 120 5561", licenseNumber: "B9567890", status: "Available" },
  { id: "DRV-117", name: "Nuwan Madushanka", contact: "+94 75 222 9090", licenseNumber: "B9678901", status: "Available" },
  { id: "DRV-121", name: "Pasindu Kithsiri", contact: "+94 74 443 1202", licenseNumber: "B9789012", status: "Available" },
  { id: "DRV-126", name: "Amila Weerasinghe", contact: "+94 72 390 1645", licenseNumber: "B9890123", status: "On Leave" },
  { id: "DRV-131", name: "Sanjula Ekanayake", contact: "+94 76 601 3378", licenseNumber: "B9901234", status: "Available" },
];

export const getDrivers = () => MOCK_DRIVERS;
export const findDriver = (id) => MOCK_DRIVERS.find((driver) => driver.id === id) ?? null;
