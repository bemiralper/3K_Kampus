export default function OgrenciDetayLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Öğrenci detayları yükleniyor"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 0' }}
    >
      <div
        style={{
          height: 112,
          borderRadius: 22,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: 14,
        }}
      >
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            style={{
              height: 140,
              borderRadius: 20,
              background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
              border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
            }}
          />
        ))}
      </div>
      <div
        style={{
          height: 220,
          borderRadius: 20,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <span className="sr-only">Öğrenci detayları yükleniyor...</span>
    </div>
  );
}
