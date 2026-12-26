export function formatSeconds(seconds: number): string {
  const whole = Math.floor(seconds)
  const fraction = Math.floor((seconds - whole) * 100)
  return `${whole}.${`${fraction}`.padStart(2, '0')}s`
}
