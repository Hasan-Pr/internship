import { useEffect, useState } from "react";
import { api } from "./api";
import type { AttendancePageData, AttendanceType, StudentAttendanceRecord } from "@logbook/shared";
import { useToast } from "./toast";
import { Pagination } from "./Pagination";

type StatusTone = "idle" | "loading" | "success" | "error";

function formatDateTime(timestamp: number) {
  return new Date(timestamp).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function pad2(num: number) {
  return String(num).padStart(2, "0");
}

const ATTENDANCE_RULES = {
  masuk: { scheduleMin: 8 * 60, limitMin: 8 * 60 + 30 },
  keluar: { scheduleMin: 17 * 60, limitMin: 17 * 60 + 30 },
};

type AttendanceConfirmation = {
  tipe: AttendanceType;
  title: string;
  confirmText: string;
  scheduleDisplay: string;
  actualTimeStr: string;
  tone: "warn" | "ok";
  message: string;
};

function formatDuration(mins: number) {
  if (mins < 60) return `${mins} menit`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} jam ${m} menit` : `${h} jam`;
}

function buildConfirmation(tipe: AttendanceType, now: Date): AttendanceConfirmation {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const actualTimeStr = `${pad2(now.getHours())}.${pad2(now.getMinutes())} WIB`;
  const rules = ATTENDANCE_RULES[tipe];

  if (tipe === "masuk") {
    const isPastLimit = nowMin > rules.limitMin;
    const wasted = isPastLimit ? nowMin - rules.limitMin : 0;
    return {
      tipe,
      title: "Apakah Anda ingin masuk?",
      confirmText: "Ya, Lanjut Masuk",
      scheduleDisplay: "08.00 (s/d 08.30)",
      actualTimeStr,
      tone: isPastLimit ? "warn" : "ok",
      message: isPastLimit
        ? `Melewati batas toleransi 30 menit (08.30 WIB). Waktu terbuang ${formatDuration(wasted)} tidak dihitung bonus, namun jam masuk tetap tercatat 08.00 WIB.`
        : "Masih dalam batas toleransi 30 menit (08.00 - 08.30 WIB). Presensi masuk dihitung normal sesuai jadwal admin.",
    };
  }

  const isBeforeSchedule = nowMin < rules.scheduleMin;
  const isPastLimit = nowMin > rules.limitMin;
  const excess = isPastLimit ? nowMin - rules.limitMin : 0;

  let message = "Masih dalam batas toleransi 30 menit setelah jam pulang (17.00 - 17.30 WIB). Presensi keluar dihitung normal sesuai jadwal admin.";
  if (isPastLimit) {
    message = `Melewati batas toleransi 30 menit (17.30 WIB). Kelebihan waktu ${formatDuration(excess)} tidak dihitung bonus, dan jam pulang tetap tercatat 17.00 WIB.`;
  } else if (isBeforeSchedule) {
    message = `Saat ini masih ${formatDuration(rules.scheduleMin - nowMin)} sebelum jadwal keluar (17.00 WIB). Apakah Anda ingin tetap keluar?`;
  }

  return {
    tipe: "keluar",
    title: "Apakah Anda ingin keluar?",
    confirmText: "Ya, Lanjut Keluar",
    scheduleDisplay: "17.00 (s/d 17.30)",
    actualTimeStr,
    tone: isPastLimit || isBeforeSchedule ? "warn" : "ok",
    message,
  };
}

export function Attendance() {
  const { pushToast } = useToast();
  const [time, setTime] = useState(new Date());
  const [data, setData] = useState<AttendancePageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<AttendanceType | null>(null);
  const [statusTone, setStatusTone] = useState<StatusTone>("idle");
  const [statusText, setStatusText] = useState('Tekan "Absen Masuk" untuk mendeteksi lokasi kamu.');
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [selectedAttendance, setSelectedAttendance] = useState<StudentAttendanceRecord | null>(null);
  const [confirmation, setConfirmation] = useState<AttendanceConfirmation | null>(null);

  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await api<AttendancePageData>(`/api/attendance?page=${page}&pageSize=10`);
      setData(res);
    } catch (err: any) {
      setError(err.message || "Gagal memuat data presensi.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [page]);

  async function submitAttendance(tipe: AttendanceType, coords: GeolocationCoordinates) {
    const res = await api<{ record: StudentAttendanceRecord }>("/api/attendance", {
      method: "POST",
      body: JSON.stringify({
        tipe,
        latitude: coords.latitude,
        longitude: coords.longitude,
      }),
    });

    const validity = res.record.statusValid
      ? `Dalam radius kantor (${res.record.jarakMeter} m), presensi valid.`
      : `Di luar radius kantor (${res.record.jarakMeter} m), presensi tetap tercatat dan perlu ditinjau.`;
    setStatusTone("success");
    setStatusText(validity);
    pushToast("success", `Presensi ${tipe} berhasil dicatat.`);
  }

  function askConfirmation(tipe: AttendanceType) {
    if (submitting !== null) return;
    setConfirmation(buildConfirmation(tipe, new Date()));
  }

  async function handleAttendance(tipe: AttendanceType) {
    if (!navigator.geolocation) {
      setStatusTone("error");
      setStatusText("Browser ini tidak mendukung geolocation.");
      return;
    }

    setSubmitting(tipe);
    setStatusTone("loading");
    setStatusText("Mendeteksi lokasi kamu...");
    setError("");

    await new Promise<void>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          try {
            await submitAttendance(tipe, position.coords);
            await load();
          } catch (err: any) {
            setStatusTone("error");
            setStatusText(err.message || "Gagal menyimpan presensi.");
            pushToast("error", err.message || "Gagal menyimpan presensi.");
          } finally {
            setSubmitting(null);
            resolve();
          }
        },
        (geoError) => {
          setStatusTone("error");
          const message = geoError.code === geoError.TIMEOUT
            ? "Lokasi belum didapat. Coba lagi di area dengan sinyal lebih baik."
            : "Tidak dapat mengakses lokasi. Pastikan izin lokasi diaktifkan di browser.";
          setStatusText(message);
          pushToast("error", message);
          setSubmitting(null);
          resolve();
        },
        {
          enableHighAccuracy: false,
          timeout: 8000,
          maximumAge: 60000,
        },
      );
    });
  }

  const days = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

  const hasMasuk = data?.today.hasMasuk ?? false;
  const hasKeluar = data?.today.hasKeluar ?? false;

  return (
    <section className="tab-content active">
      <div className="clock">
        <div className="time mono">{time.toLocaleTimeString("id-ID")}</div>
        <div className="date">{days[time.getDay()]}, {time.getDate()} {months[time.getMonth()]} {time.getFullYear()}</div>
      </div>

      <div className={`geo-status ${statusTone}`}>
        <div className="pulse" aria-hidden="true" />
        <div>
          <strong>Status lokasi</strong>
          <p>{statusText}</p>
        </div>
      </div>

      {data?.office && (
        <div className="attendance-office">
          <strong>{data.office.nama}</strong>
          <span>{data.office.alamat || "Lokasi kantor aktif"}</span>
          <span>Radius valid {data.office.radiusMeter} m</span>
        </div>
      )}

      <div className="presensi-actions">
        <button className="btn btn-accent" onClick={() => askConfirmation("masuk")} disabled={loading || submitting !== null || hasMasuk}>
          {submitting === "masuk" ? "Memproses..." : hasMasuk ? "Masuk Tercatat" : "Absen Masuk"}
        </button>
        <button className="btn btn-outline" onClick={() => askConfirmation("keluar")} disabled={loading || submitting !== null || hasKeluar}>
          {submitting === "keluar" ? "Memproses..." : hasKeluar ? "Keluar Tercatat" : "Absen Keluar"}
        </button>
      </div>

      {error && <div className="panel-error" style={{ marginBottom: 16 }}>{error}</div>}

      <p className="section-title" style={{ marginTop: 16 }}>Riwayat Hari Ini</p>
      <div className="today-log">
        {loading && <div className="empty-log">Memuat presensi...</div>}
        {!loading && data?.today.records.length === 0 && (
          <div className="empty-log">Belum ada presensi hari ini.</div>
        )}
        {!loading && data?.today.records.map((item) => (
          <button key={item.id} className="attendance-row row-button" onClick={() => setSelectedAttendance(item)}>
            <div>
              <strong>{item.tipe === "masuk" ? "Masuk" : "Keluar"}</strong>
              <span>{formatDateTime(item.waktu)}</span>
            </div>
            <span className={`status-pill ${item.statusValid ? "approved" : "rejected"}`}>
              {item.statusValid ? `${item.jarakMeter} m` : `Review ${item.jarakMeter} m`}
            </span>
          </button>
        ))}
      </div>

      <p className="section-title" style={{ marginTop: 18 }}>Riwayat Terbaru</p>
      <div className="today-log">
        {!loading && data?.recentAttendance.length === 0 && (
          <div className="empty-log">Belum ada riwayat presensi.</div>
        )}
        {!loading && data?.recentAttendance.map((item) => (
          <button key={item.id} className="attendance-row row-button" onClick={() => setSelectedAttendance(item)}>
            <div>
              <strong>{item.tipe === "masuk" ? "Masuk" : "Keluar"} • {item.officeNama}</strong>
              <span>{formatDateTime(item.waktu)}</span>
            </div>
            <span className={`status-pill ${item.statusValid ? "approved" : "rejected"}`}>
              {item.statusValid ? "Valid" : "Perlu tinjau"}
            </span>
          </button>
        ))}
      </div>
      {data && <Pagination page={data.page} total={data.total} totalPages={data.totalPages} disabled={loading} onPageChange={setPage} />}

      {confirmation && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirmAttendanceTitle">
          <div className={`confirm-card ${confirmation.tone}`}>
            <div className="confirm-head">
              <div className="confirm-icon" aria-hidden="true">
                {confirmation.tone === "warn" ? "!" : "✓"}
              </div>
              <div className="confirm-head-text">
                <span className="confirm-eyebrow">
                  {confirmation.tipe === "masuk" ? "Konfirmasi Presensi Masuk" : "Konfirmasi Presensi Keluar"}
                </span>
                <h3 id="confirmAttendanceTitle" className="confirm-title">{confirmation.title}</h3>
              </div>
              <button
                type="button"
                className="confirm-close"
                aria-label="Tutup konfirmasi"
                onClick={() => setConfirmation(null)}
              >
                ×
              </button>
            </div>

            <div className="confirm-meta">
              <div>
                <span>{confirmation.tipe === "masuk" ? "Jadwal Admin (+30m)" : "Jadwal Admin (+30m)"}</span>
                <strong>{confirmation.scheduleDisplay}</strong>
              </div>
              <div>
                <span>Waktu Saat Ini</span>
                <strong className="actual">{confirmation.actualTimeStr}</strong>
              </div>
            </div>

            <p className="confirm-rule">{confirmation.message}</p>

            <div className="confirm-actions">
              <button type="button" className="btn btn-outline" onClick={() => setConfirmation(null)}>
                Batal / Tunda
              </button>
              <button
                type="button"
                className="btn btn-accent"
                onClick={() => {
                  const tipe = confirmation.tipe;
                  setConfirmation(null);
                  void handleAttendance(tipe);
                }}
              >
                {confirmation.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedAttendance && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <p className="section-title" style={{ marginBottom: 8 }}>Detail Presensi</p>
            <h3 className="modal-title">{selectedAttendance.tipe === "masuk" ? "Masuk" : "Keluar"}</h3>
            <div className="detail-list">
              <div><strong>Waktu</strong><span>{formatDateTime(selectedAttendance.waktu)}</span></div>
              <div><strong>Office</strong><span>{selectedAttendance.officeNama}</span></div>
              <div><strong>Jarak</strong><span>{selectedAttendance.jarakMeter} m dari radius {selectedAttendance.officeRadiusMeter} m</span></div>
              <div><strong>Status</strong><span>{selectedAttendance.statusValid ? "Valid" : "Perlu tinjau"}</span></div>
              <div><strong>Koordinat</strong><span>{selectedAttendance.latitude}, {selectedAttendance.longitude}</span></div>
            </div>
            <div className="modal-actions">
              <button className="btn btn-accent" onClick={() => setSelectedAttendance(null)}>Tutup</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
