export default function MisafirLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Tek deneme kayıt yükleniyor"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 0' }}
    >
      <div
        style={{
          height: 60,
          borderRadius: 16,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <div
        style={{
          height: 320,
          borderRadius: 20,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <span className="sr-only">Tek deneme kayıt yükleniyor...</span>
    </div>
  );
}
