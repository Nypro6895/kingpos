/** The origin is fixed: incoming requests cannot choose where a private link points. */
export function bookingMessageBody(message: string, path: string) {
  if (!/^\/booking\/manage\/[a-f0-9]{64}$/.test(path)) throw new Error("Appointment link is not available.");
  const url = `https://reylumi.com${path}`;
  return message.includes(url) ? message : `${message}\n\nManage appointment: ${url}`;
}
