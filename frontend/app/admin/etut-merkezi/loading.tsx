export default function AdminEtutMerkeziLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Etüt Merkezi yükleniyor"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '8px 0' }}
    >
      <div
        style={{
          height: 60,
          borderRadius: 18,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <div
        style={{
          height: 420,
          borderRadius: 22,
          background: 'var(--aura-glass-strong, rgba(255, 255, 255, 0.72))',
          border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.08))',
        }}
      />
      <span className="sr-only">Etüt Merkezi yükleniyor...</span>
    </div>
  );
}
