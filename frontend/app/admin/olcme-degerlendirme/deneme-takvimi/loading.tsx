export default function DenemeTakvimiLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Deneme Takvimi yükleniyor"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 0' }}
    >
      <div
        style={{
          height: 112,
          borderRadius: 20,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <div
        style={{
          height: 44,
          width: 340,
          maxWidth: '100%',
          borderRadius: 999,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <div
        style={{
          height: 420,
          borderRadius: 20,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <span className="sr-only">Deneme Takvimi yükleniyor...</span>
    </div>
  );
}
