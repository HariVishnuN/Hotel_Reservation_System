import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, Flame, Lock, ShieldAlert, Zap } from 'lucide-react';
import { motion } from 'framer-motion';
import { apiRequest } from '../services/apiClient.js';
import { useToast } from '../context/ToastContext.jsx';
import { AnimatedNumber } from './AnimatedNumber.jsx';
import { MagicConfetti } from './MagicConfetti.jsx';

function offsetFutureDate(daysFromToday) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

export function RaceConditionArena({
  rooms = [],
  lockedHotelId = '',
  lockedRoomId = '',
  compact = false
}) {
  const { addToast } = useToast();
  const [selectedRoomKey, setSelectedRoomKey] = useState(
    lockedHotelId && lockedRoomId ? `${lockedHotelId}:${lockedRoomId}` : ''
  );
  const [checkIn, setCheckIn] = useState(offsetFutureDate(45));
  const [checkOut, setCheckOut] = useState(offsetFutureDate(47));
  const [concurrency, setConcurrency] = useState(10);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState(null);
  const [runId, setRunId] = useState(0);
  const [confettiKey, setConfettiKey] = useState(0);

  useEffect(() => {
    if (lockedHotelId && lockedRoomId) {
      setSelectedRoomKey(`${lockedHotelId}:${lockedRoomId}`);
    } else if (!selectedRoomKey && rooms.length > 0) {
      const openRoom = rooms.find((r) => r.roomStatus === 'Available') || rooms[0];
      setSelectedRoomKey(`${openRoom.hotelId}:${openRoom.roomId}`);
    }
  }, [lockedHotelId, lockedRoomId, rooms, selectedRoomKey]);

  const handleSimulate = async () => {
    const [hotelId, roomId] = selectedRoomKey.split(':');
    if (!roomId) {
      addToast('Select a room first to run the concurrency arena.', { type: 'warning' });
      return;
    }
    setRunning(true);
    try {
      const res = await apiRequest('/api/reservations/stress-test', {
        method: 'POST',
        body: {
          hotelId,
          roomId,
          checkIn,
          checkOut,
          concurrency: Number(concurrency)
        }
      });
      setReport(res);
      setRunId((prev) => prev + 1);
      if (res.confirmedCount === 1 && res.blockedCount > 0) {
        setConfettiKey((prev) => prev + 1);
      }
      addToast(
        `${res.confirmedCount} thread confirmed, ${res.blockedCount} blocked atomically (cleaned up).`,
        { title: 'Race Condition Arena Complete' }
      );
    } catch (err) {
      addToast(err.message, { type: 'error', title: 'Simulation Failed' });
    } finally {
      setRunning(false);
    }
  };

  const maxLatency = Math.max(1, ...(report?.threads || []).map((t) => Number(t.totalLatencyMs || 1)));

  return (
    <div className="race-arena-panel">
      <MagicConfetti triggerKey={confettiKey} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
            <span className="match-score-pill" style={{ background: 'linear-gradient(135deg, #ffedd5 0%, #ede9fe 100%)', color: '#9a3412', borderColor: '#fed7aa' }}>
              <Flame size={12} />
              <span>RACE CONDITION ARENA</span>
            </span>
            <strong style={{ fontSize: compact ? '0.9rem' : '1rem' }}>
              Live Concurrency Stress-Test Simulator
            </strong>
          </div>
          <p style={{ fontSize: '0.77rem', color: 'var(--text-muted)', marginTop: '3px' }}>
            Fires parallel mutex-locked reservations via <span className="mono">Promise.allSettled</span>, then rolls back synthetic test data cleanly.
          </p>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={running || !selectedRoomKey}
          onClick={handleSimulate}
        >
          <Zap size={14} />
          <span>{running ? `Simulating ${concurrency} Threads...` : `Simulate ${concurrency} Simultaneous Bookings`}</span>
        </button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: compact ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '10px',
          marginTop: '12px'
        }}
      >
        {!lockedRoomId && rooms.length > 0 && (
          <div className="field">
            <label htmlFor="arena-room">Target Room</label>
            <select
              id="arena-room"
              className="select"
              value={selectedRoomKey}
              onChange={(e) => setSelectedRoomKey(e.target.value)}
            >
              {rooms.map((r) => (
                <option key={`${r.hotelId}:${r.roomId}`} value={`${r.hotelId}:${r.roomId}`}>
                  {r.hotelId} • {r.roomId} ({r.roomType})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="arena-threads">Parallel Threads</label>
          <select
            id="arena-threads"
            className="select"
            value={concurrency}
            onChange={(e) => setConcurrency(Number(e.target.value))}
          >
            <option value={5}>5 Simultaneous Bots</option>
            <option value={10}>10 Simultaneous Bots</option>
            <option value={15}>15 Simultaneous Bots</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="arena-checkin">Test Check-in</label>
          <input
            id="arena-checkin"
            type="date"
            className="input"
            value={checkIn}
            onChange={(e) => setCheckIn(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="arena-checkout">Test Check-out</label>
          <input
            id="arena-checkout"
            type="date"
            className="input"
            min={checkIn}
            value={checkOut}
            onChange={(e) => setCheckOut(e.target.value)}
          />
        </div>
      </div>

      {report && (
        <div style={{ marginTop: '14px' }} key={runId}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', fontSize: '0.78rem' }}>
            <span className="status-badge status-available mono">
              <CheckCircle2 size={12} />
              <span>{report.confirmedCount} WINNER (201)</span>
            </span>
            <span className="status-badge status-reserved mono">
              <ShieldAlert size={12} />
              <span>{report.blockedCount} BLOCKED (409)</span>
            </span>
            <span className="facility-pill mono">
              <Activity size={11} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
              Total Batch: <AnimatedNumber value={report.totalDurationMs} decimals={1} suffix="ms" />
            </span>
            <span className="facility-pill" style={{ background: 'var(--aura-lavender)', color: '#5b21b6' }}>
              <Lock size={11} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
              Inventory Rolled Back Cleanly
            </span>
          </div>

          <div className="race-thread-list">
            {report.threads.map((thread, idx) => {
              const isWinner = thread.statusCode === 201;
              const pct = Math.max(16, Math.round((Number(thread.totalLatencyMs || 1) / maxLatency) * 100));
              return (
                <motion.div
                  key={thread.threadId}
                  className="race-thread-row"
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.04, duration: 0.24 }}
                >
                  <div className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {thread.syntheticGuestId}
                  </div>
                  <div className="race-bar-track" title={thread.message}>
                    <motion.div
                      className={`race-bar-fill ${isWinner ? 'winner' : 'conflict'}`}
                      initial={{ width: '0%' }}
                      animate={{ width: `${pct}%` }}
                      transition={{
                        type: 'spring',
                        stiffness: 180,
                        damping: 22,
                        delay: idx * 0.055
                      }}
                    />
                  </div>
                  <div className="mono tabular-nums" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                    <span
                      style={{
                        fontSize: '0.68rem',
                        padding: '1px 6px',
                        borderRadius: '999px',
                        fontWeight: 700,
                        background: isWinner ? '#ccfbf1' : '#ffedd5',
                        color: isWinner ? '#0f766e' : '#9a3412'
                      }}
                    >
                      {isWinner ? '201 WIN' : `${thread.statusCode} BLK`}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>
                      <AnimatedNumber value={thread.totalLatencyMs} decimals={1} suffix="ms" duration={0.45} />
                    </span>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
