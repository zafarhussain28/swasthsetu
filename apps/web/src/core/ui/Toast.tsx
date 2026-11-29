export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 rounded-panel border border-line bg-ink px-4 py-3 text-sm font-medium text-surface shadow-md"
      data-testid="toast"
    >
      {message}
    </div>
  );
}
