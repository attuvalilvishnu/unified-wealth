/** UnifiedWealth AI: the rising line of the logo with a spark. */
export function AiIcon({ size = 18, ...props }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M2.5 19L8 13.5L12 17.5L17 12"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17 1C17.5 4.2 18.8 5.5 22 6C18.8 6.5 17.5 7.8 17 11C16.5 7.8 15.2 6.5 12 6C15.2 5.5 16.5 4.2 17 1Z"
        fill="currentColor"
      />
    </svg>
  );
}
