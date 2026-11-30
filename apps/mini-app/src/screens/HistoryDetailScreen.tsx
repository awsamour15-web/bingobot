import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getHistoryDetail } from '../lib/api';
import type { HistoryDetail } from '@mada/shared';

const COLS = ['B', 'I', 'N', 'G', 'O'];

const RESULT_LABELS: Record<string, string> = {
  win: '🏆 አሸነፍ',
  loss: '😔 አልተሳካም',
  void: '↩ ተሰርዟል',
  cancelled: '✕ ተሰረዘ',
};

export default function HistoryDetailScreen() {
  const { roundId } = useParams<{ roundId: string }>();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roundId) return;
    getHistoryDetail(roundId)
      .then(setDetail)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [roundId]);

  if (loading) {
    return <div style={{ minHeight: '100dvh', background: '#0d0b22' }} />;
  }

  if (error || !detail) {
    return <div style={{ padding: 24, textAlign: 'center', color: '#e53e3e' }}>{error ?? 'Not found'}</div>;
  }

  const calledSet = new Set(detail.calledNumbers.map((cn) => cn.number));
  const grid = detail.cartelaGrid;

  return (
    <div style={{ background: 'linear-gradient(180deg, #0e0b25 0%, #0c0a1e 100%)', minHeight: '100dvh' }}>
      <div
        style={{
          background: 'linear-gradient(135deg, #241548 0%, #17102f 100%)',
          padding: '16px 16px 20px',
          borderBottom: '1px solid rgba(124,58,237,0.2)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ cursor: 'pointer', fontSize: 18, color: '#c4b5fd' }} onClick={() => navigate(-1)}>
            ←
          </span>
          <span style={{ fontWeight: 700, fontSize: 17, color: '#f1f5f9' }}>
            ጨዋታ #{detail.gameId.slice(-6).toUpperCase()}
          </span>
        </div>
        <div style={{ marginTop: 8, display: 'flex', gap: 20, fontSize: 13 }}>
          <div>
            <span style={{ opacity: 0.75 }}>ውጤት: </span>
            <strong>{RESULT_LABELS[detail.result] ?? detail.result}</strong>
          </div>
          <div>
            <span style={{ opacity: 0.75 }}>ዋጋ: </span>
            <strong>{detail.stake} ብር</strong>
          </div>
          {detail.prize > 0 && (
            <div>
              <span style={{ opacity: 0.75 }}>ሽልማት: </span>
              <strong>{detail.prize} ብር</strong>
            </div>
          )}
        </div>
      </div>

      {/* Cartela grid */}
      {grid.length > 0 && (
        <div style={{ padding: '16px' }}>
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.45)', marginBottom: 8, fontWeight: 600 }}>
            ካርቴላ #{detail.cartelaNumber}
          </div>
          <div
            style={{
              background: '#171130',
              borderRadius: 16,
              overflow: 'hidden',
              border: '1px solid rgba(124,58,237,0.2)',
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(5, 1fr)',
                background: 'linear-gradient(135deg, #7c3aed, #e040fb)',
              }}
            >
              {COLS.map((c) => (
                <div
                  key={c}
                  style={{ textAlign: 'center', color: '#fff', fontWeight: 900, padding: '10px 0', fontSize: 18 }}
                >
                  {c}
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 2, padding: 4 }}>
              {grid.map((val, i) => {
                const isFree = i === 12;
                const marked = isFree || calledSet.has(val);
                return (
                  <div
                    key={i}
                    style={{
                      aspectRatio: '1',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: isFree ? '#f5c518' : marked ? '#7c3aed' : '#241548',
                      color: isFree ? '#1a1030' : marked ? '#fff' : '#c4b5fd',
                      borderRadius: 6,
                      fontWeight: marked ? 700 : 400,
                      fontSize: 14,
                      border: isFree
                        ? '2px solid #ffd54f'
                        : marked
                          ? '1px solid rgba(167,139,250,0.6)'
                          : '1px solid rgba(124,58,237,0.25)',
                    }}
                  >
                    {isFree ? '★' : val}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Called numbers sequence */}
      <div style={{ padding: '0 16px 24px' }}>
        <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.45)', marginBottom: 8, fontWeight: 600 }}>
          የተጠሩ ቁጥሮች ({detail.calledNumbers.length})
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {detail.calledNumbers
            .sort((a, b) => a.sequence_index - b.sequence_index)
            .map(({ number, sequence_index }) => (
              <div
                key={sequence_index}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: calledSet.has(number) && grid.includes(number) ? '#7c3aed' : '#241548',
                  color: calledSet.has(number) && grid.includes(number) ? '#fff' : '#c4b5fd',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 700,
                  fontSize: 12,
                }}
              >
                {number}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
