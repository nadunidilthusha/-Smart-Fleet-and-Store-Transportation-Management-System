import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import OverrideModal from '../components/trip/OverrideModal';
import { createTrip } from '../api/tripApi';
import { getBookings } from '../api/bookingApi';
import { getVehicles } from '../api/vehicleApi';
import apiClient from '../api/apiClient';
import notify from '../utils/notify';

const pad = (n) => String(n).padStart(2, '0');

const toLocalDateStr = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const getCurrentTimeStr = () => {
  const now = new Date();
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
};

const getNextDefaultTime = () => {
  const now = new Date();
  const next = new Date(now);
  if (now.getMinutes() < 30) {
    next.setMinutes(30, 0, 0);
  } else {
    next.setHours(now.getHours() + 1, 0, 0, 0);
  }
  // If rounding crosses midnight, clamp to 23:30
  if (next.getDate() !== now.getDate()) return '23:30';
  return `${pad(next.getHours())}:${pad(next.getMinutes())}`;
};

const isDateTimeInPast = (dateStr, timeStr) => {
  if (!dateStr || !timeStr) return false;
  const dt = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(dt.getTime())) return false;
  // 2-minute grace buffer so choosing the current minute doesn't fail
  return dt.getTime() < Date.now() - 2 * 60 * 1000;
};

const formatDatePill = (dateStr) => {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

const formatBookingTime = (value) => {
  if (!value) return 'No time set';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'No time set';
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const getTripDispatchDate = (trip) => {
  if (trip?.scheduledAt) {
    const d = new Date(trip.scheduledAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const times = (trip?.bookings ?? [])
    .map((b) => (b?.requestedFor ? new Date(b.requestedFor).getTime() : NaN))
    .filter((t) => !Number.isNaN(t));
  if (times.length > 0) return new Date(Math.min(...times));
  return null;
};

const createInitialStops = () => [
  { id: 1, type: 'Pickup', location: '', selectedBookings: [] },
  { id: 2, type: 'Delivery', location: '', selectedBookings: [] },
];

const QUICK_TIME_PRESETS = [
  { value: '07:00', label: '7:00 AM' },
  { value: '08:00', label: '8:00 AM' },
  { value: '09:00', label: '9:00 AM' },
  { value: '10:00', label: '10:00 AM' },
  { value: '12:00', label: '12:00 PM' },
  { value: '14:00', label: '2:00 PM' },
  { value: '16:00', label: '4:00 PM' },
  { value: '18:00', label: '6:00 PM' },
];

const ALLOCATED_TRIP_STATUSES = new Set(['Scheduled', 'In transit', 'Delayed', 'Completed']);
const ACTIVE_VEHICLE_TRIP_STATUSES = new Set(['Scheduled', 'In transit', 'Delayed']);
const VEHICLE_CONFLICT_WINDOW_MS = 2 * 60 * 60 * 1000; // ±2 hours

const TripPlanner = () => {
  const navigate = useNavigate();
  const containerRef = useRef(null);
  const [searchParams] = useSearchParams();
  const initialDraftCode = searchParams.get('draft') || '';

  const todayStr = toLocalDateStr(new Date());

  const [draftCode, setDraftCode] = useState(initialDraftCode);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null); // 'reset' | 'cancel' | null

  const [isOverrideModalOpen, setIsOverrideModalOpen] = useState(false);
  const [openDropdownId, setOpenDropdownId] = useState(null);
  const [allocatedVehicle, setAllocatedVehicle] = useState(null);
  const [overrideVehicleData, setOverrideVehicleData] = useState(null);

  const [dbBookings, setDbBookings] = useState([]);
  const [dbVehicles, setDbVehicles] = useState([]);
  const [activeTrips, setActiveTrips] = useState([]);
  const [loading, setLoading] = useState(true);

  // Dispatch date & time chosen by the admin
  const [planDate, setPlanDate] = useState(() => toLocalDateStr(new Date()));
  const [planTime, setPlanTime] = useState(() => getNextDefaultTime());
  const [filterByDate, setFilterByDate] = useState(true);
  const [allowPastDate, setAllowPastDate] = useState(false);

  // Smart Vehicle Allocation search & filters
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState('All');
  const [onlyWithDriver, setOnlyWithDriver] = useState(false);
  const [onlyFitsLoad, setOnlyFitsLoad] = useState(false);

  const [stops, setStops] = useState(createInitialStops);

  const showToast = (toast, { scrollTop = false } = {}) => {
    const text = toast?.text || '';
    if (toast?.type === 'success') notify.success(text);
    else if (toast?.type === 'error') notify.error(text);
    else if (toast?.type === 'warning') notify.warning(text);
    else notify.info(text);
    if (scrollTop) {
      containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Fetch real bookings, vehicles, active trips (to prevent booking & vehicle double-booking), and optional draft
  useEffect(() => {
    const requests = [
      getBookings(),
      getVehicles(),
      apiClient.get('/trips').then((r) => r.data).catch(() => []),
    ];
    if (initialDraftCode) {
      requests.push(apiClient.get(`/trips/${encodeURIComponent(initialDraftCode)}`).then((r) => r.data));
    }

    Promise.all(requests)
      .then(([bookingRes, vehicleRes, existingTrips, draftTrip]) => {
        const tripsArr = Array.isArray(existingTrips) ? existingTrips : [];

        // Keep active trips (Scheduled / In transit / Delayed) to detect vehicle time-slot conflicts
        setActiveTrips(tripsArr.filter((t) => ACTIVE_VEHICLE_TRIP_STATUSES.has(t.status)));

        // Collect booking codes already allocated to an active/completed trip
        const allocatedBookingCodes = new Set();
        tripsArr.forEach((t) => {
          if (!ALLOCATED_TRIP_STATUSES.has(t.status)) return;
          (t.bookings ?? []).forEach((b) => {
            const code = typeof b === 'string' ? b : b?.code;
            if (code) allocatedBookingCodes.add(code);
          });
        });

        const draftBookingCodes = draftTrip
          ? (draftTrip.bookings ?? [])
              .map((b) => (typeof b === 'string' ? b : b?.code))
              .filter(Boolean)
          : [];

        // 1. Format Approved, unallocated Bookings (keeping bookings from current draft if resuming)
        const formattedBookings = (bookingRes.bookings || bookingRes)
          .filter((b) => {
            if (b.status !== 'Approved') return false;
            if (draftBookingCodes.includes(b.id) && !allocatedBookingCodes.has(b.id)) return true;
            if (allocatedBookingCodes.has(b.id)) return false;
            return true;
          })
          .map((b) => ({
            id: b.id,
            pickup: b.pickup,
            dest: b.destination,
            items: b.items?.map((i) => i.item).join(', ') || '',
            qty: `${b.units} units`,
            weight: b.units,
            priority: b.priority,
            requestedFor: b.requestedFor || null,
            requestedDate: b.requestedFor ? toLocalDateStr(b.requestedFor) : '',
          }));
        setDbBookings(formattedBookings);

        // 2. Format Vehicles safely
        const formattedVehicles = (vehicleRes.data || vehicleRes).map((v) => ({
          id: v.plate,
          type: v.type || 'Vehicle',
          driver: v.driver || 'Unassigned',
          hasDriver: Boolean(v.driver && v.driver !== 'Unassigned'),
          loc: v.hub || 'Unknown',
          maxWeight: parseInt(String(v.capacity ?? '').replace(/[^\d]/g, ''), 10) || 5000,
        }));
        setDbVehicles(formattedVehicles);

        // 3. Hydrate state if resuming a saved draft
        if (draftTrip) {
          setDraftCode(draftTrip.code || initialDraftCode);

          if (draftTrip.scheduledAt) {
            const d = new Date(draftTrip.scheduledAt);
            if (!Number.isNaN(d.getTime())) {
              const dStr = toLocalDateStr(d);
              const tStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
              setPlanDate(dStr);
              setPlanTime(tStr);
              if (isDateTimeInPast(dStr, tStr)) {
                setAllowPastDate(true);
              }
            }
          }

          if (draftTrip.vehicle?.plate) {
            setAllocatedVehicle(draftTrip.vehicle.plate);
          }

          const sortedDraftStops = [...(draftTrip.stops ?? [])].sort(
            (a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)
          );

          if (sortedDraftStops.length > 0) {
            const assignedBookings = new Set();
            const restoredStops = sortedDraftStops.map((s, idx) => {
              const locName = s.store?.name || '';
              const stopType = s.type || (idx === 0 ? 'Pickup' : 'Delivery');
              let selectedBookings = [];

              if (stopType === 'Pickup' && locName) {
                selectedBookings = draftBookingCodes.filter((code) => {
                  if (assignedBookings.has(code)) return false;
                  const bk = formattedBookings.find((x) => x.id === code);
                  if (bk && bk.pickup === locName) {
                    assignedBookings.add(code);
                    return true;
                  }
                  return false;
                });
              }

              return {
                id: idx + 1,
                type: stopType,
                location: locName,
                selectedBookings,
              };
            });
            setStops(restoredStops);
          }
        } else {
          // Default to today if it has orders, otherwise the earliest upcoming (non-past) date with orders
          const nowDateStr = toLocalDateStr(new Date());
          const upcomingDates = [
            ...new Set(formattedBookings.map((b) => b.requestedDate).filter((d) => d && d >= nowDateStr)),
          ].sort();

          if (upcomingDates.length > 0 && !upcomingDates.includes(nowDateStr)) {
            setPlanDate(upcomingDates[0]);
            setPlanTime('08:00');
          }
        }

        setLoading(false);
      })
      .catch((err) => {
        console.error('Failed to load data', err);
        showToast({ type: 'error', text: 'Failed to load bookings or vehicles. Please refresh and try again.' });
        setLoading(false);
      });
  }, [initialDraftCode]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (!event.target.closest('.custom-dropdown-container')) setOpenDropdownId(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Handle Dispatch Date change smoothly
  const handlePlanDateChange = (newDate) => {
    if (!newDate) return;
    if (!allowPastDate && newDate < todayStr) {
      notify.warning("Past dates are locked. Enable 'Allow past dates' to select an earlier date.");
      return;
    }
    setPlanDate(newDate);

    // If switching to today and selected time is already in the past, bump to next upcoming slot
    if (!allowPastDate && newDate === todayStr && isDateTimeInPast(newDate, planTime)) {
      setPlanTime(getNextDefaultTime());
    }
  };

  // Handle toggling "Allow past dates" off while a past date/time is selected
  const handleToggleAllowPast = (checked) => {
    setAllowPastDate(checked);
    if (!checked) {
      if (planDate < todayStr) {
        setPlanDate(todayStr);
        setPlanTime(getNextDefaultTime());
      } else if (planDate === todayStr && isDateTimeInPast(planDate, planTime)) {
        setPlanTime(getNextDefaultTime());
      }
    }
  };

  // Detect vehicles already allocated to an active trip within ±2 hours of selected Dispatch Date & Time
  const vehicleConflictMap = useMemo(() => {
    const map = {};
    if (!planDate || !planTime) return map;

    const selectedDate = new Date(`${planDate}T${planTime}:00`);
    const selectedTs = selectedDate.getTime();
    if (Number.isNaN(selectedTs)) return map;

    activeTrips.forEach((trip) => {
      if (draftCode && trip.code === draftCode) return;
      const plate = trip.vehicle?.plate;
      if (!plate) return;

      const tripDate = getTripDispatchDate(trip);
      if (!tripDate) return;

      if (Math.abs(tripDate.getTime() - selectedTs) < VEHICLE_CONFLICT_WINDOW_MS) {
        map[plate] = {
          code: trip.code,
          status: trip.status,
          timeText: formatBookingTime(tripDate),
        };
      }
    });

    return map;
  }, [activeTrips, planDate, planTime, draftCode]);

  // If admin changes Dispatch Date/Time to a slot where the selected vehicle is already booked, unselect it
  useEffect(() => {
    if (allocatedVehicle && vehicleConflictMap[allocatedVehicle]) {
      const conflict = vehicleConflictMap[allocatedVehicle];
      setAllocatedVehicle(null);
      notify.warning(
        `Vehicle ${allocatedVehicle} was unselected — already allocated to ${conflict.code} (${conflict.timeText}).`
      );
    }
  }, [allocatedVehicle, vehicleConflictMap]);

  // Group counts of available approved bookings by requestedDate for quick-select pills
  const { availableDateCounts, pastOrderCount } = useMemo(() => {
    const counts = {};
    let pastCount = 0;
    dbBookings.forEach((b) => {
      if (!b.requestedDate) return;
      if (b.requestedDate < todayStr) pastCount += 1;
      counts[b.requestedDate] = (counts[b.requestedDate] || 0) + 1;
    });

    const entries = Object.entries(counts)
      .filter(([dateStr]) => allowPastDate || dateStr >= todayStr)
      .sort(([a], [b]) => a.localeCompare(b));

    return { availableDateCounts: entries, pastOrderCount: pastCount };
  }, [dbBookings, allowPastDate, todayStr]);

  // Bookings available to pick based on the selected date filter
  const visibleBookings = useMemo(() => {
    if (!filterByDate || !planDate) return dbBookings;
    return dbBookings.filter((b) => b.requestedDate === planDate);
  }, [dbBookings, filterByDate, planDate]);

  const allSelectedIds = stops.flatMap((s) => (s.type === 'Pickup' ? s.selectedBookings : []));
  const activeBookings = dbBookings.filter((b) => allSelectedIds.includes(b.id));
  const totalWeight = activeBookings.reduce((sum, b) => sum + b.weight, 0);
  const pendingDestinations = [...new Set(activeBookings.map((b) => b.dest))];

  // Keep locations populated from visible bookings (falling back to all bookings + selected stop locations)
  const LOCATIONS = useMemo(() => {
    const source = visibleBookings.length > 0 ? visibleBookings : dbBookings;
    const set = new Set([
      ...source.map((b) => b.pickup),
      ...source.map((b) => b.dest),
      ...stops.map((s) => s.location).filter(Boolean),
    ]);
    return [...set].sort();
  }, [visibleBookings, dbBookings, stops]);

  // Earliest requestedFor among selected bookings (shown in Required By KPI card)
  const requiredByText = useMemo(() => {
    const times = activeBookings
      .map((b) => (b.requestedFor ? new Date(b.requestedFor).getTime() : NaN))
      .filter((t) => !Number.isNaN(t));
    if (times.length > 0) return formatBookingTime(new Date(Math.min(...times)));
    return planDate ? `${formatDatePill(planDate)}, ${planTime}` : 'Immediate';
  }, [activeBookings, planDate, planTime]);

  const vehicleTypes = useMemo(() => {
    return ['All', ...new Set(dbVehicles.map((v) => v.type).filter(Boolean))];
  }, [dbVehicles]);

  const vehicles = useMemo(() => {
    return dbVehicles
      .map((v) => {
        const conflict = vehicleConflictMap[v.id] || null;

        if (conflict) {
          return {
            ...v,
            isBooked: true,
            bookedTrip: conflict,
            matchScore: -1,
            matchLabel: `Booked · ${conflict.code}`,
            matchColor: 'bg-red-100 text-red-700 border border-red-200',
            message: `Allocated to ${conflict.code} (${conflict.timeText}). Cancel ${conflict.code} or select another vehicle.`,
            disabled: true,
          };
        }

        let matchScore = 100;
        let matchLabel = '';
        let matchColor = '';
        let message = '';
        let disabled = false;

        if (totalWeight === 0) {
          matchScore = v.hasDriver ? 70 : 60;
          matchLabel = 'Available';
          matchColor = 'bg-slate-100 text-slate-700';
          message = 'Select bookings to calculate capacity fit.';
        } else if (totalWeight > v.maxWeight) {
          matchScore = 30;
          matchLabel = 'Over Capacity';
          matchColor = 'bg-red-100 text-red-700';
          message = `Needs ${totalWeight.toLocaleString()} units (exceeds by ${(totalWeight - v.maxWeight).toLocaleString()}).`;
          disabled = true;
        } else {
          const util = (totalWeight / v.maxWeight) * 100;
          if (util > 75) {
            matchScore = 98;
            matchLabel = '98% Match';
            matchColor = 'bg-green-100 text-green-700';
            message = `Optimal usage (${Math.round(util)}%).`;
          } else if (util > 40) {
            matchScore = 85;
            matchLabel = '85% Match';
            matchColor = 'bg-yellow-100 text-yellow-800';
            message = `Moderate usage (${Math.round(util)}%).`;
          } else {
            matchScore = 60;
            matchLabel = '60% Match';
            matchColor = 'bg-gray-100 text-gray-700';
            message = `Underutilized (${Math.round(util)}%).`;
          }
        }

        const firstStopLoc = stops.find((s) => s.type === 'Pickup')?.location;
        if (totalWeight > 0 && firstStopLoc && v.loc !== firstStopLoc && !disabled) {
          matchScore -= 15;
          matchLabel = `${matchScore}% Match`;
          message += ` Deadhead from ${v.loc}.`;
          if (matchScore < 90) matchColor = 'bg-yellow-100 text-yellow-800';
        }

        return {
          ...v,
          isBooked: false,
          bookedTrip: null,
          matchScore,
          matchLabel,
          matchColor,
          message,
          disabled,
        };
      })
      .sort((a, b) => {
        if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
        if (a.hasDriver !== b.hasDriver) return a.hasDriver ? -1 : 1;
        return a.id.localeCompare(b.id);
      });
  }, [totalWeight, stops, dbVehicles, vehicleConflictMap]);

  const filteredVehicles = useMemo(() => {
    const q = vehicleSearch.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (vehicleTypeFilter !== 'All' && v.type !== vehicleTypeFilter) return false;
      if (onlyWithDriver && !v.hasDriver) return false;
      if (onlyFitsLoad && v.disabled) return false;
      if (!q) return true;
      return `${v.id} ${v.type} ${v.driver} ${v.loc} ${v.bookedTrip?.code || ''}`.toLowerCase().includes(q);
    });
  }, [vehicles, vehicleSearch, vehicleTypeFilter, onlyWithDriver, onlyFitsLoad]);

  const selectedVehicleObj = useMemo(
    () => vehicles.find((v) => v.id === allocatedVehicle) || null,
    [vehicles, allocatedVehicle]
  );

  const handleAddStop = () => {
    const newId = stops.length > 0 ? Math.max(...stops.map((s) => s.id)) + 1 : 1;
    const nextUnmappedDest = pendingDestinations.find(
      (dest) => !stops.some((s) => s.type === 'Delivery' && s.location === dest)
    );
    setStops([
      ...stops,
      {
        id: newId,
        type: nextUnmappedDest ? 'Delivery' : 'Pickup',
        location: nextUnmappedDest || '',
        selectedBookings: [],
      },
    ]);
  };

  const updateStop = (id, key, value) => {
    setStops(stops.map((s) => (s.id === id ? { ...s, [key]: value, selectedBookings: [] } : s)));
  };

  const toggleBooking = (stopId, bookingId) => {
    setStops(
      stops.map((s) => {
        if (s.id === stopId) {
          const isSelected = s.selectedBookings.includes(bookingId);
          const newBookings = isSelected
            ? s.selectedBookings.filter((id) => id !== bookingId)
            : [...s.selectedBookings, bookingId];
          return { ...s, selectedBookings: newBookings };
        }
        return s;
      })
    );
  };

  // Save current work as a Draft (no vehicle required)
  const handleSaveDraft = async ({ navigateAfter = false } = {}) => {
    const filledStops = stops.filter((s) => s.location);
    if (filledStops.length === 0 && allSelectedIds.length === 0 && !allocatedVehicle) {
      showToast(
        { type: 'warning', text: 'Select at least one stop location or booking before saving a draft.' },
        { scrollTop: true }
      );
      return false;
    }

    setSavingDraft(true);
    const scheduledAt = planDate && planTime ? new Date(`${planDate}T${planTime}:00`).toISOString() : undefined;

    try {
      const saved = await createTrip({
        isDraft: true,
        allowPastDate,
        draftCode: draftCode || undefined,
        vehiclePlate: allocatedVehicle || undefined,
        bookings: allSelectedIds,
        stops: filledStops.map((s, index) => ({
          storeName: s.location,
          sequence: index + 1,
          type: s.type,
        })),
        load: totalWeight,
        scheduledAt,
      });

      const savedCode = saved?.code || draftCode || 'Draft';
      setDraftCode(savedCode);

      if (navigateAfter) {
        navigate('/trips?tab=Drafts', {
          state: { toast: { type: 'success', text: `Draft ${savedCode} saved.` } },
        });
      } else {
        showToast({
          type: 'success',
          code: savedCode,
          text: `Draft ${savedCode} saved. You can finish allocation anytime from Trip History → Drafts.`,
        });
      }
      return true;
    } catch (err) {
      showToast(
        { type: 'error', text: err.response?.data?.message || 'Could not save draft. Try again.' },
        { scrollTop: true }
      );
      return false;
    } finally {
      setSavingDraft(false);
    }
  };

  // Reset form after double confirmation
  const executeReset = () => {
    setStops(createInitialStops());
    setAllocatedVehicle(null);
    setPlanDate(todayStr);
    setPlanTime(getNextDefaultTime());
    setAllowPastDate(false);
    setVehicleSearch('');
    setVehicleTypeFilter('All');
    setOnlyWithDriver(false);
    setOnlyFitsLoad(false);
    setOpenDropdownId(null);
    setConfirmAction(null);
    showToast({ type: 'info', text: 'Trip planner form has been reset.' });
  };

  const handleFinalConfirm = async () => {
    if (!planDate || !planTime) {
      return showToast({ type: 'error', text: 'Please select a dispatch date and departure time.' }, { scrollTop: true });
    }
    if (!allowPastDate && isDateTimeInPast(planDate, planTime)) {
      return showToast(
        {
          type: 'error',
          text: "Dispatch date & time cannot be in the past. Choose a future time or check 'Allow past dates'.",
        },
        { scrollTop: true }
      );
    }
    if (stops.some((s) => !s.location)) {
      return showToast({ type: 'error', text: 'Please select a location for all stops.' }, { scrollTop: true });
    }
    if (stops.some((s) => s.type === 'Pickup' && s.selectedBookings.length === 0)) {
      return showToast(
        { type: 'error', text: 'Each Pickup stop must have at least one booking selected.' },
        { scrollTop: true }
      );
    }
    if (!allocatedVehicle) {
      return showToast(
        { type: 'error', text: 'Please allocate a vehicle (or use Force Allocate) before confirming.' },
        { scrollTop: true }
      );
    }
    if (vehicleConflictMap[allocatedVehicle]) {
      const conflict = vehicleConflictMap[allocatedVehicle];
      return showToast(
        {
          type: 'error',
          text: `Vehicle ${allocatedVehicle} is already allocated to ${conflict.code} (${conflict.timeText}).`,
        },
        { scrollTop: true }
      );
    }

    let runningInventory = 0;
    for (let stop of stops) {
      if (stop.type === 'Pickup') {
        const load = activeBookings
          .filter((b) => stop.selectedBookings.includes(b.id))
          .reduce((sum, b) => sum + b.weight, 0);
        runningInventory += load;
      } else {
        const drop = activeBookings
          .filter((b) => b.dest === stop.location)
          .reduce((sum, b) => sum + b.weight, 0);
        runningInventory -= drop;
      }
      if (runningInventory < 0) {
        return showToast(
          { type: 'error', text: 'Route sequence invalid: a delivery stop appears before its pickup.' },
          { scrollTop: true }
        );
      }
    }

    const scheduledAt = new Date(`${planDate}T${planTime}:00`).toISOString();
    setSubmitting(true);

    try {
      const created = await createTrip({
        isDraft: false,
        allowPastDate,
        draftCode: draftCode || undefined,
        vehiclePlate: allocatedVehicle,
        bookings: allSelectedIds,
        stops: stops.map((s, index) => ({
          storeName: s.location,
          sequence: index + 1,
          type: s.type,
        })),
        load: totalWeight,
        scheduledAt,
      });

      const codeText = created?.code ? ` (${created.code})` : '';
      navigate('/trips', {
        state: {
          toast: {
            type: 'success',
            text: `Route confirmed${codeText} for ${formatDatePill(planDate)} at ${planTime} with vehicle ${allocatedVehicle}.`,
          },
        },
      });
    } catch (err) {
      showToast(
        { type: 'error', text: err.response?.data?.message || 'Failed to create trip. Try again.' },
        { scrollTop: true }
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="p-10 text-center">Loading planner data...</div>;

  return (
    <div ref={containerRef} className="flex-1 flex flex-col min-w-0 bg-slate-50 p-6 overflow-auto">
      <div className="flex justify-between items-start mb-4 gap-4">
        <div>
          <div className="text-xs text-gray-500 mb-1">
            Operations / Trip Planning / {draftCode ? `Draft ${draftCode}` : 'New'}
          </div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-gray-900">Unified Route &amp; Allocation</h1>
            {draftCode && (
              <span className="rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                Draft: {draftCode}
              </span>
            )}
          </div>
        </div>

        {/* Top-right Actions: Reset, Cancel (double-confirm), Save Draft */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setConfirmAction('reset')}
            className="px-3.5 py-2 bg-white border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 shadow-sm"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction('cancel')}
            className="px-3.5 py-2 bg-white border border-red-200 rounded-md text-sm font-medium text-red-600 hover:bg-red-50 shadow-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={savingDraft}
            onClick={() => handleSaveDraft()}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-md text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            {savingDraft ? 'Saving...' : draftCode ? 'Update Draft' : 'Save Draft'}
          </button>
        </div>
      </div>

      {/* Dispatch Schedule, Quick Time Selector & Booking Date Filter Bar */}
      <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm mb-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label htmlFor="plan-date" className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                Dispatch Date
              </label>
              <input
                id="plan-date"
                type="date"
                min={allowPastDate ? undefined : todayStr}
                value={planDate}
                onChange={(e) => handlePlanDateChange(e.target.value)}
                className="h-9 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="plan-time" className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                Departure Time
              </label>
              <input
                id="plan-time"
                type="time"
                min={!allowPastDate && planDate === todayStr ? getCurrentTimeStr() : undefined}
                value={planTime}
                onChange={(e) => setPlanTime(e.target.value)}
                className="h-9 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={filterByDate}
                onChange={(e) => setFilterByDate(e.target.checked)}
                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Only show bookings for this date ({visibleBookings.length})</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 cursor-pointer select-none px-2.5 py-1.5 rounded-md bg-slate-50 border border-gray-200 hover:bg-slate-100">
              <input
                type="checkbox"
                checked={allowPastDate}
                onChange={(e) => handleToggleAllowPast(e.target.checked)}
                className="rounded border-gray-300 text-amber-600 focus:ring-amber-500"
              />
              <span>
                Allow past dates
                {pastOrderCount > 0 && !allowPastDate ? ` (${pastOrderCount} older)` : ''}
              </span>
            </label>
          </div>

          {/* Quick-jump pills for dates that have approved unallocated bookings */}
          {availableDateCounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-gray-500 mr-1">Dates with orders:</span>
              {availableDateCounts.map(([dateStr, count]) => {
                const isPastPill = dateStr < todayStr;
                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => {
                      setPlanDate(dateStr);
                      setFilterByDate(true);
                      if (!allowPastDate && dateStr === todayStr && isDateTimeInPast(dateStr, planTime)) {
                        setPlanTime(getNextDefaultTime());
                      }
                    }}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      planDate === dateStr && filterByDate
                        ? 'bg-blue-600 text-white border-blue-600'
                        : isPastPill
                        ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                        : 'bg-slate-50 text-gray-700 border-gray-200 hover:bg-blue-50 hover:text-blue-700'
                    }`}
                  >
                    {formatDatePill(dateStr)} ({count})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* User-friendly Quick Departure Time Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-gray-100">
          <span className="text-xs font-medium text-gray-500 mr-1">Quick time:</span>
          {planDate === todayStr && (
            <button
              type="button"
              onClick={() => setPlanTime(getNextDefaultTime())}
              className="px-2.5 py-1 rounded-md text-xs font-semibold border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
            >
              Next slot ({getNextDefaultTime()})
            </button>
          )}
          {QUICK_TIME_PRESETS.map((preset) => {
            const disabledPreset = !allowPastDate && isDateTimeInPast(planDate, preset.value);
            const isActive = planTime === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                disabled={disabledPreset}
                onClick={() => setPlanTime(preset.value)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : disabledPreset
                    ? 'bg-gray-50 text-gray-300 border-gray-100 cursor-not-allowed line-through'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-5 mb-6">
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Payload</p>
          <div className="mt-1">
            <span className="text-2xl font-bold text-blue-600">{totalWeight.toLocaleString()}</span>
            <span className="text-sm text-gray-500 ml-1">units</span>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Active Bookings</p>
          <div className="mt-1">
            <span className="text-2xl font-bold text-gray-900">{activeBookings.length}</span>
            <span className="text-sm text-gray-500 ml-1">Orders</span>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Route Stops</p>
          <div className="mt-1">
            <span className="text-2xl font-bold text-gray-900">{stops.length} Stops</span>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Required By</p>
          <div className="mt-1 text-lg font-bold text-gray-900">{requiredByText}</div>
        </div>
      </div>

      <div className="flex gap-6 items-start pb-10">
        {/* Left: Dynamic Stop Sequence */}
        <div className="w-1/2 flex flex-col gap-6">
          <div className="bg-white rounded-lg border border-gray-200 shadow-sm flex flex-col">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
              <h2 className="font-semibold text-gray-800">Dynamic Stop Sequence</h2>
              <button
                onClick={handleAddStop}
                className="text-sm text-blue-600 font-medium hover:text-blue-700 flex items-center gap-1 bg-blue-50 px-3 py-1.5 rounded-md border border-blue-200"
              >
                <span>+</span> Add Stop
              </button>
            </div>

            <div className="p-6">
              {stops.map((stop, index) => {
                const isLast = index === stops.length - 1;
                const isPickup = stop.type === 'Pickup';

                const availableHere = visibleBookings.filter((b) => b.pickup === stop.location);
                const selectableBookings = availableHere.filter(
                  (b) => !allSelectedIds.includes(b.id) || stop.selectedBookings.includes(b.id)
                );

                const droppingHere = activeBookings.filter((b) => b.dest === stop.location);

                return (
                  <div key={stop.id} className={`flex gap-4 relative ${!isLast ? 'pb-8' : ''}`}>
                    {!isLast && <div className="absolute left-[15px] top-8 bottom-0 w-0.5 bg-gray-200"></div>}

                    <div
                      className={`w-8 h-8 rounded-full border-2 flex items-center justify-center font-bold text-sm z-10 bg-white ${
                        isPickup ? 'border-blue-500 text-blue-600' : 'border-orange-500 text-orange-600'
                      }`}
                    >
                      {index + 1}
                    </div>

                    <div className="flex-1 rounded-lg p-4 relative border border-gray-200 bg-white shadow-sm hover:shadow transition-shadow">
                      {index > 0 && (
                        <button
                          onClick={() => setStops(stops.filter((s) => s.id !== stop.id))}
                          className="absolute top-4 right-4 text-gray-400 hover:text-red-600 transition-colors"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      )}

                      <div className="flex gap-3 mb-4 pr-8">
                        <select
                          value={stop.type}
                          onChange={(e) => updateStop(stop.id, 'type', e.target.value)}
                          className="px-2 py-1.5 border border-gray-200 rounded text-xs font-bold uppercase bg-gray-50 text-gray-700 outline-none focus:border-blue-500"
                        >
                          <option value="Pickup">Pickup</option>
                          <option value="Delivery">Delivery</option>
                        </select>
                        <select
                          value={stop.location}
                          onChange={(e) => updateStop(stop.id, 'location', e.target.value)}
                          className={`flex-1 px-3 py-1.5 border rounded text-sm font-semibold outline-none focus:ring-2 focus:ring-blue-500/20 ${
                            !stop.location ? 'border-red-300 bg-red-50 text-red-700' : 'border-gray-200 text-gray-900'
                          }`}
                        >
                          <option value="" disabled>
                            Select Location...
                          </option>
                          {LOCATIONS.map((loc) => (
                            <option key={loc} value={loc}>
                              {loc}
                            </option>
                          ))}
                        </select>
                      </div>

                      {isPickup && stop.location && (
                        <div className="custom-dropdown-container">
                          <div className="space-y-2 mb-3">
                            {stop.selectedBookings.map((bkId) => {
                              const b = dbBookings.find((x) => x.id === bkId);
                              if (!b) return null;
                              const dateMismatch = b.requestedDate && planDate && b.requestedDate !== planDate;
                              return (
                                <div key={b.id} className="p-3 border border-blue-100 bg-blue-50/30 rounded-md text-sm">
                                  <div className="flex justify-between items-start mb-1">
                                    <div className="flex items-center gap-2">
                                      <span className="font-bold text-blue-700">{b.id}</span>
                                      {dateMismatch && (
                                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                          Requested {formatDatePill(b.requestedDate)}
                                        </span>
                                      )}
                                    </div>
                                    <span className="font-bold text-gray-900">{b.weight.toLocaleString()} units</span>
                                  </div>
                                  <div className="text-xs text-gray-500 mb-1">
                                    {b.pickup} <span className="mx-1">→</span>{' '}
                                    <span className="font-medium text-gray-800">{b.dest}</span>
                                  </div>
                                  <div className="text-[11px] text-gray-500">
                                    Requested for:{' '}
                                    <span className="font-medium text-gray-700">{formatBookingTime(b.requestedFor)}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="relative">
                            <button
                              onClick={() => setOpenDropdownId(openDropdownId === stop.id ? null : stop.id)}
                              className={`text-xs font-semibold px-3 py-2 rounded w-full text-left flex justify-between items-center transition-colors ${
                                stop.selectedBookings.length === 0
                                  ? 'bg-red-50 text-red-600 border border-red-200'
                                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                              }`}
                            >
                              + Select Bookings to Load <span>▾</span>
                            </button>
                            {openDropdownId === stop.id && (
                              <div className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 rounded-md shadow-lg z-20 max-h-60 overflow-y-auto">
                                {selectableBookings.length === 0 ? (
                                  <div className="p-4 text-xs text-gray-500 text-center">
                                    {filterByDate
                                      ? `No unallocated approved bookings from this store on ${formatDatePill(planDate)}.`
                                      : 'No unallocated approved bookings from this location.'}
                                  </div>
                                ) : (
                                  selectableBookings.map((b) => (
                                    <div
                                      key={b.id}
                                      onClick={() => toggleBooking(stop.id, b.id)}
                                      className="px-4 py-3 hover:bg-blue-50 border-b border-gray-50 flex items-start gap-3 cursor-pointer"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={stop.selectedBookings.includes(b.id)}
                                        readOnly
                                        className="mt-1"
                                      />
                                      <div className="flex-1">
                                        <div className="flex justify-between items-center">
                                          <span className="font-semibold text-sm text-gray-900">
                                            {b.id}{' '}
                                            <span className="font-normal text-gray-500 ml-1">({b.weight} units)</span>
                                          </span>
                                          <span className="text-[11px] font-medium text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                                            {formatBookingTime(b.requestedFor)}
                                          </span>
                                        </div>
                                        <div className="text-xs text-gray-500 mt-0.5">To: {b.dest}</div>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {!isPickup && stop.location && (
                        <div className="bg-orange-50/30 border border-orange-100 rounded-md p-4">
                          {droppingHere.length === 0 ? (
                            <p className="text-xs text-gray-500">No loaded bookings are destined for this location yet.</p>
                          ) : (
                            <>
                              <p className="text-xs font-bold text-orange-800 uppercase mb-2">Automated Unloading</p>
                              <ul className="space-y-2">
                                {droppingHere.map((b) => (
                                  <li
                                    key={b.id}
                                    className="text-sm flex justify-between items-center border-b border-orange-100 pb-2 last:border-0 last:pb-0"
                                  >
                                    <div>
                                      <span className="font-semibold text-gray-900">{b.id}</span>
                                      <span className="ml-2 text-xs text-gray-500">
                                        ({formatBookingTime(b.requestedFor)})
                                      </span>
                                    </div>
                                    <span className="font-medium text-orange-600">-{b.weight.toLocaleString()} units</span>
                                  </li>
                                ))}
                              </ul>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Compact, Searchable Smart Vehicle Allocation */}
        <div className="w-1/2 flex flex-col">
          <div className="bg-white rounded-lg border border-gray-200 shadow-sm flex flex-col p-5">
            <div className="flex justify-between items-start gap-3 mb-3">
              <div>
                <h2 className="font-semibold text-gray-800">Smart Vehicle Allocation</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Showing {filteredVehicles.length} of {vehicles.length} vehicles · ranked by availability &amp; payload
                </p>
              </div>
              {selectedVehicleObj && (
                <span className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-green-50 border border-green-200 px-2.5 py-1 text-xs font-semibold text-green-700">
                  Selected: {selectedVehicleObj.id}
                </span>
              )}
            </div>

            {/* Search & Filter Controls */}
            <div className="space-y-2 pb-3 mb-3 border-b border-gray-100">
              <div className="flex gap-2">
                <input
                  type="search"
                  value={vehicleSearch}
                  onChange={(e) => setVehicleSearch(e.target.value)}
                  placeholder="Search plate, type, or driver..."
                  className="h-9 flex-1 rounded-md border border-gray-200 bg-slate-50 px-3 text-xs outline-none focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20"
                />
                <select
                  value={vehicleTypeFilter}
                  onChange={(e) => setVehicleTypeFilter(e.target.value)}
                  className="h-9 rounded-md border border-gray-200 bg-slate-50 px-2.5 text-xs font-medium text-gray-700 outline-none focus:border-blue-500 focus:bg-white"
                >
                  {vehicleTypes.map((t) => (
                    <option key={t} value={t}>
                      {t === 'All' ? 'All types' : t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyWithDriver((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    onlyWithDriver
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-slate-50'
                  }`}
                >
                  Has driver
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyFitsLoad((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    onlyFitsLoad
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-slate-50'
                  }`}
                >
                  Available &amp; fits payload
                </button>
                {(vehicleSearch || vehicleTypeFilter !== 'All' || onlyWithDriver || onlyFitsLoad) && (
                  <button
                    type="button"
                    onClick={() => {
                      setVehicleSearch('');
                      setVehicleTypeFilter('All');
                      setOnlyWithDriver(false);
                      setOnlyFitsLoad(false);
                    }}
                    className="ml-auto text-xs font-medium text-blue-600 hover:underline"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            </div>

            {/* Bounded Scrollable Compact Vehicle List */}
            <div className="max-h-[440px] overflow-y-auto pr-1 flex flex-col gap-2 mb-4">
              {filteredVehicles.length === 0 ? (
                <div className="py-10 text-center text-xs text-gray-500 border border-dashed border-gray-200 rounded-lg">
                  No vehicles match your filter. Try clearing the search or toggles.
                </div>
              ) : (
                filteredVehicles.map((v) => {
                  const isSelected = allocatedVehicle === v.id;
                  return (
                    <div
                      key={v.id}
                      className={`border rounded-lg px-3.5 py-2.5 transition-colors ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/40 ring-1 ring-blue-500/20'
                          : v.isBooked
                          ? 'border-red-200 bg-red-50/40 opacity-85'
                          : v.disabled
                          ? 'border-red-100 bg-red-50/20 opacity-85'
                          : 'border-gray-200 hover:border-gray-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-gray-900 text-sm">{v.id}</span>
                            <span className="text-[11px] text-gray-600 bg-gray-100 px-2 py-0.5 rounded">{v.type}</span>
                            <span className={`font-semibold text-[11px] px-2 py-0.5 rounded ${v.matchColor}`}>
                              {v.matchLabel}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 flex-wrap text-xs text-gray-600">
                            <span>
                              Driver:{' '}
                              <span className={v.hasDriver ? 'font-medium text-gray-800' : 'text-gray-400'}>
                                {v.driver}
                              </span>
                            </span>
                            <span className="text-gray-300">•</span>
                            <span className={`font-semibold ${v.disabled ? 'text-red-600' : 'text-gray-800'}`}>
                              {v.maxWeight.toLocaleString()} units
                            </span>
                          </div>
                          <p
                            title={v.message}
                            className={`mt-0.5 text-[11px] ${v.isBooked ? 'text-red-700 font-medium' : v.disabled ? 'text-red-600 truncate' : 'text-gray-500 truncate'}`}
                          >
                            {v.message}
                          </p>
                        </div>

                        <div className="shrink-0 flex flex-col items-end gap-1">
                          {v.isBooked ? (
                            <>
                              <span className="px-3 py-1 bg-red-100 text-red-700 font-semibold text-xs rounded border border-red-200 cursor-not-allowed">
                                Booked
                              </span>
                              <button
                                type="button"
                                onClick={() => navigate('/trips?tab=Scheduled')}
                                className="text-[11px] font-medium text-blue-600 hover:underline"
                              >
                                Manage {v.bookedTrip?.code} →
                              </button>
                            </>
                          ) : isSelected ? (
                            <button
                              type="button"
                              onClick={() => setAllocatedVehicle(null)}
                              className="px-3 py-1.5 bg-green-100 text-green-700 font-bold text-xs rounded border border-green-200 hover:bg-green-200"
                            >
                              Allocated ✓
                            </button>
                          ) : v.disabled ? (
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideVehicleData(v);
                                setIsOverrideModalOpen(true);
                              }}
                              className="px-3 py-1.5 font-medium text-xs rounded bg-red-100 text-red-700 border border-red-200 hover:bg-red-200"
                            >
                              Force
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setAllocatedVehicle(v.id)}
                              className="px-3.5 py-1.5 bg-white border border-gray-300 text-gray-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 font-medium text-xs rounded shadow-xs"
                            >
                              Allocate
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Pinned Selected Summary + Confirm Button */}
            <div className="pt-3 border-t border-gray-100 space-y-2.5">
              {selectedVehicleObj && (
                <div className="flex items-center justify-between rounded-md bg-blue-50 border border-blue-200 px-3 py-2 text-xs">
                  <div className="text-blue-900">
                    <span className="font-bold">{selectedVehicleObj.id}</span> ({selectedVehicleObj.type}) ·{' '}
                    {selectedVehicleObj.driver} · {selectedVehicleObj.maxWeight.toLocaleString()} units
                  </div>
                  <button
                    type="button"
                    onClick={() => setAllocatedVehicle(null)}
                    className="font-semibold text-blue-700 hover:underline ml-2"
                  >
                    Clear
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={handleFinalConfirm}
                className={`px-8 py-2.5 rounded-md text-sm font-bold shadow-md transition-colors w-full disabled:opacity-60 ${
                  allocatedVehicle
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'bg-gray-300 text-gray-500 cursor-not-allowed'
                }`}
              >
                {submitting ? 'Confirming...' : 'Confirm Route & Dispatch'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Double-Confirmation Modal for Reset or Cancel */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-gray-200">
            <h3 className="text-lg font-bold text-gray-900">
              {confirmAction === 'reset' ? 'Reset Trip Plan?' : 'Cancel Trip Planning?'}
            </h3>
            <p className="mt-2 text-sm text-gray-600">
              {confirmAction === 'reset'
                ? 'This will clear all selected stops, loaded bookings, and vehicle allocation on this screen. Are you sure you want to reset?'
                : 'Any unsaved changes to this trip plan will be lost. You can save it as a draft first or discard and return to Trip History.'}
            </p>

            <div className="mt-6 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Keep Editing
              </button>

              {confirmAction === 'cancel' && (
                <button
                  type="button"
                  disabled={savingDraft}
                  onClick={async () => {
                    const ok = await handleSaveDraft({ navigateAfter: true });
                    if (ok) setConfirmAction(null);
                  }}
                  className="px-4 py-2 rounded-md bg-amber-500 hover:bg-amber-600 text-sm font-semibold text-white disabled:opacity-60"
                >
                  Save Draft &amp; Leave
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (confirmAction === 'reset') {
                    executeReset();
                  } else {
                    setConfirmAction(null);
                    navigate('/trips');
                  }
                }}
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-sm font-semibold text-white"
              >
                {confirmAction === 'reset' ? 'Yes, Reset Form' : 'Discard & Leave'}
              </button>
            </div>
          </div>
        </div>
      )}

      <OverrideModal
        isOpen={isOverrideModalOpen}
        onClose={() => setIsOverrideModalOpen(false)}
        onConfirm={(reason) => {
          setAllocatedVehicle(overrideVehicleData.id);
          setIsOverrideModalOpen(false);
          showToast(
            {
              type: 'warning',
              text: `Override logged for ${overrideVehicleData.id} — Reason: "${reason}".`,
            },
            { scrollTop: true }
          );
        }}
        vehicle={overrideVehicleData}
      />
    </div>
  );
};

export default TripPlanner;