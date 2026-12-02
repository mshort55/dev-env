export function printUsage(syntax: string) {
  const message = `Usage: ${syntax}`;
  if (process.argv.length === 3 && process.argv[2] === '--help') {
    console.log(message);
    return 0;
  }
  console.error(message);
  return 2;
}
