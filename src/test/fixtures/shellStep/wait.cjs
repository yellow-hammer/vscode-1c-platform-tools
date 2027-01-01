if (process.argv.includes('--pid')) {
	process.stdout.write(`pid=${process.pid}\n`);
}

// Дольше лимита шага, но процесс завершится сам, даже если оболочка не остановит его.
setTimeout(() => {}, 5000);
