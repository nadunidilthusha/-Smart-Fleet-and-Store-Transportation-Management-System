import mongoose from "mongoose";
import Trip from "./trips.model.js";
import Vehicle from "../vehicles/vehicles.model.js";
import Booking from "../bookings/bookings.model.js";
import Store from "../stores/stores.model.js";
import ApiError from "../../utils/ApiError.js";
import { notifyStore } from "../notifications/notifications.service.js";

// Business logic and database access for trips lives here.

export const ACTIVE_TRIP_STATUSES = ["Scheduled", "In transit", "Delayed"];

// Generate collision-proof Trip IDs (TR-0001, TR-0002, ...) using the counters collection
async function getNextTripCode() {
  const counters = mongoose.connection.collection("counters");

  // Ensure the counter is at least the highest existing TR-xxxx code in the trips collection
  const existing = await Trip.find({ code: /^TR-\d+$/ }).select("code").lean();
  const maxNum = existing.reduce((max, t) => {
    const n = parseInt(String(t.code).replace("TR-", ""), 10);
    return Number.isNaN(n) ? max : Math.max(max, n);
  }, 0);

  await counters.updateOne({ _id: "trip" }, { $max: { seq: maxNum } }, { upsert: true });

  const res = await counters.findOneAndUpdate(
    { _id: "trip" },
    { $inc: { seq: 1 } },
    { returnDocument: "after", upsert: true }
  );

  const nextSeq = res?.seq ?? res?.value?.seq ?? maxNum + 1;
  return `TR-${String(nextSeq).padStart(4, "0")}`;
}

export async function hasActiveTrip(vehicleId, { session = null } = {}) {
  return Boolean(await Trip.exists({ vehicle: vehicleId, status: { $in: ACTIVE_TRIP_STATUSES } }).session(session));
}

export async function getBusyDriverIds({ excludeTripId } = {}) {
  const filter = { status: { $in: ACTIVE_TRIP_STATUSES }, vehicle: { $ne: null } };
  if (excludeTripId) filter._id = { $ne: excludeTripId };
  const vehicleIds = await Trip.distinct("vehicle", filter);
  if (vehicleIds.length === 0) return new Set();
  const vehicles = await Vehicle.find({ _id: { $in: vehicleIds } }).select("driverDetails.id");
  return new Set(vehicles.map((vehicle) => vehicle.driverDetails?.id).filter(Boolean));
}

export async function assertDriverFreeForTrip(vehicleId, options) {
  const vehicle = await Vehicle.findById(vehicleId).select("driverDetails.id driverDetails.name");
  const driverId = vehicle?.driverDetails?.id;
  if (!driverId) return;
  if ((await getBusyDriverIds(options)).has(driverId)) {
    throw ApiError.conflict(`${vehicle.driverDetails.name || driverId} is already on another active trip.`);
  }
}

export function parseCapacity(text) {
  const value = Number(String(text ?? "").replace(/[^\d.]/g, "")) || 0;
  return { value, unit: /kg/i.test(String(text ?? "")) ? "kg" : "units" };
}

export function calculateLoad(bookings, capacityText) {
  const { value, unit } = parseCapacity(capacityText);
  if (!value) return 0;
  const lines = bookings.flatMap((b) => b.items ?? []);
  const byWeight = unit === "kg" && lines.length > 0 && lines.every((l) => l.item?.weightKg > 0);
  const used = lines.reduce((sum, l) => sum + l.quantity * (byWeight ? l.item.weightKg : 1), 0);
  return Math.round((used / value) * 100);
}

export async function releaseVehicleIfIdle(vehicleId, { session = null } = {}) {
  if (!vehicleId) return false;
  if (await hasActiveTrip(vehicleId, { session })) return false;
  if (await Booking.exists({ vehicle: vehicleId, status: "Approved" }).session(session)) return false;
  const result = await Vehicle.updateOne({ _id: vehicleId, status: "In Use" }, { $set: { status: "Available" } }, { session });
  return result.modifiedCount > 0;
}

export async function revalidateTrip(tripId, { session = null } = {}) {
  const trip = await Trip.findById(tripId).session(session);
  if (!trip) return null;
  const vehicleBefore = trip.vehicle ? String(trip.vehicle) : null;
  const loadBefore = trip.load;

  const bookings = await Booking.find({ _id: { $in: trip.bookings }, status: { $in: ["Approved", "Completed"] } })
    .select("pickup destination status items")
    .populate("items.item", "weightKg")
    .session(session)
    .lean();
  const carrying = bookings.filter((b) => b.status === "Approved");

  trip.bookings = trip.bookings.filter((id) => bookings.some((b) => String(b._id) === String(id)));

  const vehicle = trip.vehicle ? await Vehicle.findById(trip.vehicle).select("capacity").session(session).lean() : null;
  trip.load = vehicle ? calculateLoad(carrying, vehicle.capacity) : 0;

  const notStarted = ["Scheduled", "Unallocated"].includes(trip.status);
  if (bookings.length === 0) {
    if (notStarted) {
      trip.stops = [];
      trip.route = "";
      trip.vehicle = undefined;
      trip.driver = undefined;
      trip.status = "Unallocated";
    }
  } else {
    const needed = new Set(bookings.flatMap((b) => [String(b.pickup), String(b.destination)]));
    const kept = trip.stops.filter((stop) => stop.status !== "Pending" || needed.has(String(stop.store)));
    if (kept.length !== trip.stops.length) {
      const labels = String(trip.route ?? "").split("→").map((s) => s.trim());
      if (labels.length === trip.stops.length) {
        trip.route = trip.stops.map((stop, i) => (kept.includes(stop) ? labels[i] : null)).filter(Boolean).join(" → ");
      } else {
        const stores = await Store.find({ _id: { $in: kept.map((s) => s.store) } }).select("name shortName").session(session).lean();
        trip.route = kept.map((s) => stores.find((st) => String(st._id) === String(s.store))?.shortName ?? "").filter(Boolean).join(" → ");
      }
      trip.stops = kept.map((stop, i) => ({ store: stop.store, sequence: i + 1, status: stop.status }));
    }
  }

  await trip.save({ session });
  const vehicleReleased = vehicleBefore ? await releaseVehicleIfIdle(vehicleBefore, { session }) : false;
  return { code: trip.code, loadBefore, load: trip.load, status: trip.status, stops: trip.stops.length, vehicleReleased };
}

export async function releaseBookingFromTrips({ bookingId, session = null }) {
  const booking = await Booking.findById(bookingId).select("vehicle").session(session).lean();
  const trips = await Trip.find({ bookings: bookingId, status: { $in: ACTIVE_TRIP_STATUSES } }).select("_id").session(session).lean();
  await Booking.updateOne({ _id: bookingId }, { $unset: { vehicle: 1, driver: 1 } }, { session });
  const results = [];
  for (const { _id } of trips) {
    await Trip.updateOne({ _id }, { $pull: { bookings: bookingId } }, { session });
    results.push(await revalidateTrip(_id, { session }));
  }
  await releaseVehicleIfIdle(booking?.vehicle, { session });
  return results.filter(Boolean);
}

/* =====================================================================
   ADMIN TRIP CREATION, DRAFTS, CANCELLATION & STORE VIEWS
   ===================================================================== */

export async function createTrip(payload) {
  const { vehiclePlate, bookings = [], stops = [], load = 0, scheduledAt, isDraft = false, draftCode, allowPastDate = false } = payload;
  
  // 1. Find Vehicle (optional when saving as Draft)
  let vehicle = null;
  if (vehiclePlate) {
    vehicle = await Vehicle.findOne({ plate: vehiclePlate });
    if (!vehicle) throw ApiError.notFound("Vehicle not found");
  } else if (!isDraft) {
    throw ApiError.badRequest("Vehicle is required to schedule a trip");
  }

  // 2. Find Bookings
  const bookingDocs = bookings.length > 0 ? await Booking.find({ code: { $in: bookings } }) : [];

  // 2b. Prevent double-booking the same order on two active/completed trips
  // (Cancelled trips are excluded, so bookings from a cancelled trip can be re-selected)
  if (!isDraft && bookingDocs.length > 0) {
    const bookingIds = bookingDocs.map((b) => b._id);
    const conflictFilter = {
      status: { $in: [...ACTIVE_TRIP_STATUSES, "Completed"] },
      bookings: { $in: bookingIds },
    };
    if (draftCode) conflictFilter.code = { $ne: draftCode };

    const conflictingTrips = await Trip.find(conflictFilter)
      .select("code bookings")
      .populate("bookings", "code")
      .lean();

    if (conflictingTrips.length > 0) {
      const selectedSet = new Set(bookings);
      const alreadyAssigned = [
        ...new Set(
          conflictingTrips.flatMap((t) =>
            (t.bookings ?? []).map((b) => b?.code).filter((c) => c && selectedSet.has(c))
          )
        ),
      ];
      throw ApiError.conflict(
        `Booking(s) ${alreadyAssigned.join(", ")} are already allocated to another trip.`
      );
    }
  }

  // 2b-ii. Prevent dispatching in the past unless admin explicitly enabled allowPastDate
  const parsedScheduledAtCheck = scheduledAt ? new Date(scheduledAt) : null;
  if (
    !isDraft &&
    !allowPastDate &&
    parsedScheduledAtCheck &&
    !Number.isNaN(parsedScheduledAtCheck.getTime()) &&
    parsedScheduledAtCheck.getTime() < Date.now() - 5 * 60 * 1000
  ) {
    throw ApiError.badRequest(
      "Dispatch date and time cannot be in the past. Select an upcoming time or enable 'Allow past dates'."
    );
  }

  // 2c. Prevent double-booking the same vehicle within ±2 hours of the same Dispatch Date & Time

  if (!isDraft && vehicle && parsedScheduledAtCheck && !Number.isNaN(parsedScheduledAtCheck.getTime())) {
    const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
    const windowStart = new Date(parsedScheduledAtCheck.getTime() - TWO_HOURS_MS);
    const windowEnd = new Date(parsedScheduledAtCheck.getTime() + TWO_HOURS_MS);

    const vehicleConflictFilter = {
      vehicle: vehicle._id,
      status: { $in: ACTIVE_TRIP_STATUSES },
      scheduledAt: { $gt: windowStart, $lt: windowEnd },
    };
    if (draftCode) vehicleConflictFilter.code = { $ne: draftCode };

    const conflictingVehicleTrip = await Trip.findOne(vehicleConflictFilter)
      .select("code scheduledAt status")
      .lean();

    if (conflictingVehicleTrip) {
      const conflictTime = new Date(conflictingVehicleTrip.scheduledAt).toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
      throw ApiError.conflict(
        `Vehicle ${vehicle.plate} is already allocated to trip ${conflictingVehicleTrip.code} (${conflictTime}). Select another vehicle or cancel ${conflictingVehicleTrip.code}.`
      );
    }
  }

  // 3. Map Stops (skip empty stops if saving a partial draft)
  const validStops = stops.filter((s) => s.storeName);
  const storeNames = validStops.map((s) => s.storeName);
  const storeDocs = storeNames.length > 0 ? await Store.find({ name: { $in: storeNames } }) : [];

  const formattedStops = validStops.map((stop, index) => {
    const store = storeDocs.find((s) => s.name === stop.storeName);
    if (!store) throw ApiError.badRequest(`Store not found: ${stop.storeName}`);
    return {
      store: store._id,
      sequence: stop.sequence ?? index + 1,
      status: !isDraft && index === 0 ? "Arrived" : "Pending",
      type: stop.type,
    };
  });

  // Generate Route string e.g. "Main Store → Ja-Ela"
  const routeString = validStops.map((s) => s.storeName).join(" → ");

  // Parse scheduledAt safely if provided
  const parsedScheduledAt = scheduledAt ? new Date(scheduledAt) : null;
  const validScheduledAt =
    parsedScheduledAt && !Number.isNaN(parsedScheduledAt.getTime()) ? parsedScheduledAt : undefined;

  const targetStatus = isDraft ? "Draft" : "Scheduled";

  let trip;
  if (draftCode) {
    // Update existing draft (either keep as Draft or promote to Scheduled)
    trip = await Trip.findOne({ code: draftCode });
    if (!trip) throw ApiError.notFound("Draft trip not found");

    trip.route = routeString;
    trip.vehicle = vehicle ? vehicle._id : undefined;
    trip.driver = vehicle ? vehicle.driver : undefined;
    trip.bookings = bookingDocs.map((b) => b._id);
    trip.stops = formattedStops;
    trip.load = load;
    trip.scheduledAt = validScheduledAt;
    trip.status = targetStatus;
    trip.nextStop = validStops[0]?.storeName || "Stop 1";
    await trip.save();
  } else {
    // Generate atomic Trip Code from counters collection
    const code = await getNextTripCode();

    trip = await Trip.create({
      code,
      route: routeString,
      vehicle: vehicle ? vehicle._id : undefined,
      driver: vehicle ? vehicle.driver : undefined,
      bookings: bookingDocs.map((b) => b._id),
      stops: formattedStops,
      load,
      scheduledAt: validScheduledAt,
      status: targetStatus,
      nextStop: validStops[0]?.storeName || "Stop 1",
    });
  }

  // Only lock bookings and notify stores when actually dispatched (not for Drafts)
  if (!isDraft && vehicle) {
    if (bookingDocs.length > 0) {
      await Booking.updateMany(
        { _id: { $in: bookingDocs.map((b) => b._id) } },
        { $set: { vehicle: vehicle._id, driver: vehicle.driver } }
      );
    }

    const uniqueStoreIds = [...new Set(formattedStops.map((s) => String(s.store)))];
    await Promise.all(
      uniqueStoreIds.map((storeId) =>
        notifyStore({
          storeId,
          type: "trip",
          severity: "info",
          title: "New trip scheduled",
          message: `Trip ${trip.code} (${routeString}) has been scheduled with vehicle ${vehicle.plate}.`,
          link: `/trip-progress/${trip.code}`,
        })
      )
    );
  }

  return trip;
}

export async function updateTripStatus(code, newStatus) {
  const trip = await Trip.findOne({ code });
  if (!trip) throw ApiError.notFound("Trip not found");

  if (trip.status === "Cancelled") {
    throw ApiError.badRequest("Cancelled trips cannot be modified.");
  }

  if (newStatus === "Cancelled") {
    if (trip.status !== "Scheduled") {
      throw ApiError.badRequest("Only Scheduled trips can be cancelled.");
    }

    const vehicleId = trip.vehicle;
    trip.status = "Cancelled";
    await trip.save();

    // Release allocated bookings so they appear again in Trip Planner for selection
    if (trip.bookings && trip.bookings.length > 0) {
      await Booking.updateMany(
        { _id: { $in: trip.bookings } },
        { $unset: { vehicle: 1, driver: 1 } }
      );
    }

    // Free up the vehicle if it has no other active trips or bookings
    if (vehicleId) {
      await releaseVehicleIfIdle(vehicleId);
    }

    // Notify all pickup & destination stores that this trip was cancelled
    const uniqueStoreIds = [...new Set((trip.stops ?? []).map((s) => String(s.store)).filter(Boolean))];
    await Promise.all(
      uniqueStoreIds.map((storeId) =>
        notifyStore({
          storeId,
          type: "trip",
          severity: "warning",
          title: `Trip ${trip.code} Cancelled`,
          message: `Trip ${trip.code} (${trip.route || "route"}) has been cancelled by Admin. Allocated bookings have been released for rescheduling.`,
          link: `/trip-progress/${trip.code}`,
        })
      )
    );

    return trip;
  }

  trip.status = newStatus;

  if (newStatus === "Completed") {
    trip.stops = trip.stops.map((stop) => ({
      ...(stop.toObject ? stop.toObject() : stop),
      status: "Completed",
    }));
  }

  await trip.save();

  if (newStatus === "Completed") {
    if (trip.bookings && trip.bookings.length > 0) {
      await Booking.updateMany({ _id: { $in: trip.bookings } }, { $set: { status: "Completed" } });
    }
    if (trip.vehicle) {
      await releaseVehicleIfIdle(trip.vehicle);
    }
  }

  // Notify all pickup & destination stores on status change
  const uniqueStoreIds = [...new Set((trip.stops ?? []).map((s) => String(s.store)).filter(Boolean))];
  await Promise.all(
    uniqueStoreIds.map((storeId) =>
      notifyStore({
        storeId,
        type: "trip",
        severity: newStatus === "Delayed" ? "warning" : "info",
        title: `Trip ${trip.code} ${newStatus}`,
        message: `Trip ${trip.code} (${trip.route || "route"}) status changed to ${newStatus}.`,
        link: `/trip-progress/${trip.code}`,
      })
    )
  );

  return trip;
}

export async function deleteDraftTrip(code) {
  const trip = await Trip.findOne({ code });
  if (!trip) throw ApiError.notFound("Draft trip not found");
  if (trip.status !== "Draft") {
    throw ApiError.badRequest("Only draft trips can be deleted.");
  }
  await Trip.deleteOne({ _id: trip._id });
  return { deleted: true, code };
}

export async function getStoreTrips(user) {
  if (!user.storeId) throw ApiError.forbidden("No store assigned");

  // Hide unfinished admin Drafts from the Store portal (Cancelled trips remain visible so stores know)
  const trips = await Trip.find({ "stops.store": user.storeId, status: { $ne: "Draft" } })
    .populate("vehicle", "plate type")
    .populate("driver", "name")
    .populate("stops.store", "name")
    .populate("bookings", "code")
    .sort({ createdAt: -1 })
    .lean();

  return trips.map((trip) => ({
    code: trip.code,
    status: trip.status,
    scheduledAt: trip.scheduledAt || null,
    nextStop: trip.nextStop || "Calculating...",
    vehicle: trip.vehicle,
    stops: trip.stops,
    bookings: trip.bookings,
  }));
}

export async function getOneStoreTrip(code, user) {
  if (!user.storeId) throw ApiError.forbidden("No store assigned");

  const trip = await Trip.findOne({ code, "stops.store": user.storeId, status: { $ne: "Draft" } })
    .populate("vehicle", "plate type")
    .populate("driver", "name")
    .populate("stops.store", "name")
    .populate("bookings", "code")
    .lean();

  if (!trip) throw ApiError.notFound("Trip not found");
  return trip;
}

export async function completeStoreTrip(tripCode, user) {
  if (!user.storeId) throw ApiError.forbidden("No store assigned");

  // 1. Find the trip
  const trip = await Trip.findOne({ code: tripCode, "stops.store": user.storeId });
  if (!trip) throw ApiError.notFound("Trip not found");
  if (trip.status === "Cancelled") {
    throw ApiError.badRequest("Cancelled trips cannot be completed.");
  }

  // 2. Update Trip Status
  trip.status = "Completed";
  trip.stops = trip.stops.map((stop) => ({ ...stop, status: "Completed" }));
  await trip.save();

  // 3. Update Bookings inside this trip to 'Completed'
  if (trip.bookings && trip.bookings.length > 0) {
    await Booking.updateMany({ _id: { $in: trip.bookings } }, { $set: { status: "Completed" } });
  }

  // 4. Free up the vehicle
  if (trip.vehicle) {
    await releaseVehicleIfIdle(trip.vehicle);
  }

  return trip;
}