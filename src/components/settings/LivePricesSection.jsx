"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/common/Button";
import { usePreferences } from "@/components/layout/PreferencesContext";
import styles from "./SettingsView.module.css";

const TEXT = {
  admin:
    "On. As the admin, your dashboard updates every 10 seconds while the market is open, and at any hour with crypto held.",
  approved:
    "On. Your dashboard updates every 10 seconds while the market is open, and at any hour with crypto held.",
  requested:
    "Asked. The admin has your request; you will get a notice with the answer.",
  declined: "Not approved for now. You can ask again.",
  none: "Your dashboard updates every 5 minutes. With live prices, net worth and your investments update every 10 seconds while the market is open. They are given by the admin: ask here.",
};

/**
 * Live prices, a section of the Dashboard layout card: on for the admin and the members the admin approved; the others ask here, or take
 * a waiting request back. While one waits it is read fresh when shown, so the admin's answer
 * shows without a reload.
 */
export function LivePricesSection() {
  const { user } = usePreferences();
  const [status, setStatus] = useState(user?.liveStatus || "none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const waiting = user?.liveStatus === "requested";
  useEffect(() => {
    if (!user?.id || !waiting) return undefined;
    let active = true;
    fetch("/api/live-prices")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => active && data?.status && setStatus(data.status))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id, waiting]);

  const send = async (method) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/live-prices", { method });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not save that.");
      setStatus(body.status);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!user?.id) return null;
  return (
    <section className={styles.subSection} aria-labelledby="live-prices-title">
      <h3 id="live-prices-title" className={styles.subTitle}>
        Live prices
      </h3>
      <p className={styles.muted}>{TEXT[status] || TEXT.none}</p>
      {(status === "none" || status === "declined") && (
        <div>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => send("POST")}
          >
            {status === "declined" ? "Ask again" : "Ask for live prices"}
          </Button>
        </div>
      )}
      {status === "requested" && (
        <div>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => send("DELETE")}
          >
            Take back the request
          </Button>
        </div>
      )}
      {/* Turned on or off since the page loaded: the dashboard follows after a reload */}
      {(status === "approved" || status === "admin") !==
        Boolean(user?.livePrices) && (
        <p className={styles.statusMsg}>
          Reload the dashboard to see the change.
        </p>
      )}
      {error && (
        <p className={styles.errorMsg} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
