import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  createVehicle,
  getVehicle,
  getVehicleFormOptions,
  mapVehicleRecordToForm,
  parseApiError,
  updateVehicle,
} from "../../api/vehicleApi";
import notify from "../../utils/notify";
import BasicVehicleDetails from "./BasicVehicleDetails";
import AssignmentAndInitialStatus from "./AssignmentAndInitialStatus";
import MaintenanceAndRegistration from "./MaintenanceAndRegistration";
import { validateVehicleForm } from "./FormValidation";

// Default values seeded to mirror the FleetLine mockup example
const INITIAL_FORM = {
  vehicleId: "VEH-2024-089",
  plateNumber: "",
  vehicleTypeModel: "Isuzu NPR 75 (Light Truck)",
  capacityKg: "3500",
  assignedDriver: "",
  currentHub: "",
  initialMileage: "12450",
  fuelLevel: 85,
  operationalStatus: "available",
  revenueLicenseExpiry: "",
  nextServiceDueKm: "",
  insurancePolicyRef: "",
  documents: [],
};

// Shared action button styles for Cancel / Draft / Primary
const outlineBtn =
  "rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 disabled:cursor-not-allowed disabled:opacity-50";
const primaryBtn =
  "inline-flex items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-blue-400";

// Add Vehicle form; the same form is reused for editing at /vehicles/:id/edit
export default function AddVehicle() {
  // Vehicle code from the URL when editing (undefined when adding)
  const { id: editId } = useParams();
  const isEdit = Boolean(editId);
  // While editing, wait for the saved vehicle before showing the form
  const [isLoading, setIsLoading] = useState(isEdit);
  // Whether the vehicle being edited is still a draft (keeps the Save as Draft button available)
  const [wasDraft, setWasDraft] = useState(false);
  // Hold the full form payload in one controlled state object
  const [formData, setFormData] = useState(INITIAL_FORM);
  // Track per-field validation messages after submit or live clear
  const [errors, setErrors] = useState({});
  // Reflect save-in-progress UI for the primary action buttons
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Surface a short success banner after a valid local submit
  const [submitSuccess, setSubmitSuccess] = useState("");
  // Driver and hub dropdown options loaded from GET /vehicles/form-options
  const [driverOptions, setDriverOptions] = useState([]);
  const [hubOptions, setHubOptions] = useState([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  // Anchor used to scroll the page to the first validation problem
  const formTopRef = useRef(null);
  // Incrementing counter used when suggesting the next vehicle ID
  const idCounterRef = useRef(89);
  const navigate = useNavigate();

  // Keep the browser tab title in sync with this form page
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${isEdit ? "Edit" : "Add"} Vehicle | Smart Fleet`;
    return () => {
      document.title = previousTitle;
    };
  }, [isEdit]);

  // Edit mode: load the saved vehicle (including its driver and hub) from the backend
  useEffect(() => {
    if (!editId) return undefined;
    let active = true;
    setIsLoading(true);
    getVehicle(editId)
      .then((record) => {
        if (!active) return;
        setFormData(mapVehicleRecordToForm(record));
        setWasDraft(Boolean(record.isDraft));
      })
      .catch((err) => {
        if (active) setErrors({ form: parseApiError(err, "Unable to load this vehicle.").message });
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editId]);

  // Load real drivers (availability comes from active trips) and hubs for the Assignment section dropdowns
  const loadFormOptions = useCallback(async () => {
    try {
      const { drivers, hubs } = await getVehicleFormOptions(editId);
      setDriverOptions(drivers || []);
      setHubOptions(hubs || []);
    } catch (err) {
      setErrors((prev) => ({ ...prev, form: parseApiError(err, "Unable to load drivers and stores.").message }));
    } finally {
      setOptionsLoading(false);
    }
  }, [editId]);

  useEffect(() => {
    loadFormOptions();
  }, [loadFormOptions]);

  // Dismiss success feedback as soon as the user starts editing again
  const dismissSuccess = () => {
    if (submitSuccess) setSubmitSuccess("");
  };

  // Clear a single field error when that field changes
  const clearFieldError = (name) => {
    if (!errors[name]) return;
    setErrors((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  // Generic change handler for text, number, select, range, and date inputs
  const handleChange = (event) => {
    const { name, value, type } = event.target;
    dismissSuccess();
    setFormData((prev) => ({
      ...prev,
      [name]: type === "range" ? Number(value) : value,
    }));
    clearFieldError(name);
  };

  // Update operational status from the tile selector component
  const handleOperationalStatus = (status) => {
    dismissSuccess();
    setFormData((prev) => ({ ...prev, operationalStatus: status }));
    clearFieldError("operationalStatus");
  };

  // Replace the documents array when files are added or removed
  const handleDocumentsChange = (files) => {
    dismissSuccess();
    setFormData((prev) => ({ ...prev, documents: files }));
    clearFieldError("documents");
  };

  // Suggest the next incremental FleetLine vehicle ID
  const handleSuggestId = () => {
    dismissSuccess();
    idCounterRef.current += 1;
    const nextId = `VEH-2024-${String(idCounterRef.current).padStart(3, "0")}`;
    setFormData((prev) => ({ ...prev, vehicleId: nextId }));
    clearFieldError("vehicleId");
  };

  // Shared submit pipeline for draft and full add actions
  const submitForm = async ({ asDraft }) => {
    const nextErrors = validateVehicleForm(formData, { asDraft });
    const selectedDriver = driverOptions.find((driver) => driver.value === formData.assignedDriver);
    if (!asDraft && selectedDriver?.disabled) {
      nextErrors.assignedDriver = `${selectedDriver.name || "Selected driver"} is already assigned to another active vehicle.`;
    }
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      notify.warning("Please fix the highlighted fields.");
      formTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    setIsSubmitting(true);
    const toastId = notify.loading(asDraft ? "Saving draft…" : isEdit ? "Updating vehicle…" : "Adding vehicle…");
    try {
      // Persist through vehicleApi (POST /vehicles, or PATCH /vehicles/:id when editing)
      if (isEdit) await updateVehicle(editId, formData, { asDraft });
      else await createVehicle(formData, { asDraft });
      const successMsg = asDraft
        ? "Draft saved. You can continue editing this vehicle later."
        : isEdit
          ? "Vehicle updated successfully."
          : "Vehicle added successfully. It is now available on the Vehicles list.";
      notify.dismiss(toastId);
      notify.success(successMsg);
      if (!asDraft) {
        if (!isEdit) setFormData(INITIAL_FORM);
        // Give the user a moment to see success, then return to the list
        setTimeout(() => navigate("/vehicles"), 700);
      }
    } catch (err) {
      // Show the server message plus any per-field validation errors it returned
      const { message, fieldErrors } = parseApiError(err, "Unable to save vehicle.");
      setErrors({ ...fieldErrors, form: message });
      notify.dismiss(toastId);
      notify.error(message);
      // A driver may have just gone on a trip: refresh availability so the dropdown is up to date
      if (fieldErrors.assignedDriver) loadFormOptions();
      formTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Full validation submit for the primary Add Vehicle action
  const handleSubmit = async (event) => {
    event.preventDefault();
    await submitForm({ asDraft: false });
  };

  // Lighter validation path used by Save as Draft
  const handleSaveDraft = async () => {
    await submitForm({ asDraft: true });
  };

  // Edit mode: show a loading or error state until the saved vehicle is available
  if (isEdit && (isLoading || errors.form) && !formData.plateNumber) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center text-sm shadow-sm">
        {isLoading ? (
          <span className="text-slate-500">Loading vehicle…</span>
        ) : (
          <span className="text-red-600">
            {errors.form}{" "}
            <Link to="/vehicles" className="font-medium underline">
              Back to Vehicles
            </Link>
          </span>
        )}
      </div>
    );
  }

  return (
    <div>
      <div ref={formTopRef} />

      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        {/* Form header with back link */}
        <div className="border-b border-slate-100 px-5 py-5 sm:px-7">
          <Link
            to="/vehicles"
            className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-blue-600"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back to Vehicles
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{isEdit ? "Edit Vehicle" : "Add Vehicle"}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {isEdit
              ? `Update details for vehicle ${editId}.`
              : "Register and configure new vehicle for fleet operations across stores."}
          </p>
        </div>

        <div className="space-y-8 px-5 py-6 sm:px-7">
          {/* Success and validation banners */}
          {submitSuccess && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              {submitSuccess}
            </div>
          )}
          {(Object.keys(errors).length > 0 || errors.form) && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {errors.form || "Please fix the highlighted fields before continuing."}
            </div>
          )}

          <BasicVehicleDetails
            values={formData}
            errors={errors}
            onChange={handleChange}
            onSuggestId={handleSuggestId}
            idLocked={isEdit}
            hubOptions={hubOptions}
          />

          <div className="border-t border-slate-100 pt-8">
            <AssignmentAndInitialStatus
              values={formData}
              errors={errors}
              onChange={handleChange}
              onStatusSelect={handleOperationalStatus}
              driverOptions={driverOptions}
              hubOptions={hubOptions}
              optionsLoading={optionsLoading}
              disabled={isSubmitting}
            />
          </div>

          <div className="border-t border-slate-100 pt-8">
            <MaintenanceAndRegistration
              values={formData}
              errors={errors}
              onChange={handleChange}
              onFilesChange={handleDocumentsChange}
              disabled={isSubmitting}
            />
          </div>
        </div>

        {/* Footer sync note + single action button group */}
        <div className="flex flex-col gap-4 border-t border-slate-100 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <p className="flex items-center gap-2 text-xs text-slate-500">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-50 text-blue-600">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M12 20a8 8 0 100-16 8 8 0 000 16z" />
              </svg>
            </span>
            {(() => {
              const active = hubOptions.filter((hub) => !hub.disabled).length;
              return active > 0
                ? `Vehicle details will sync across all ${active} active store${active === 1 ? "" : "s"} immediately.`
                : "Vehicle details will sync across active stores once stores are added.";
            })()}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/vehicles")}
              disabled={isSubmitting}
              className={outlineBtn}
            >
              Cancel
            </button>
            {(!isEdit || wasDraft) && (
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={isSubmitting}
                className={outlineBtn}
              >
                Save as Draft
              </button>
            )}
            <button type="submit" disabled={isSubmitting} className={primaryBtn}>
              {isSubmitting ? "Saving..." : isEdit ? "Save Changes" : "+ Add Vehicle"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
