const fs = require('node:fs');

if (fs.existsSync('first.pid')) {
	// Вторая попытка не должна застать работающую первую.
	const pid = Number(fs.readFileSync('first.pid', 'utf8'));
	try {
		process.kill(pid, 0);
		console.error('Первая попытка ещё работает');
		process.exitCode = 1;
	} catch (error) {
		if (error.code !== 'ESRCH') {
			throw error;
		}
	}
} else {
	fs.writeFileSync('first.pid', String(process.pid));
	setTimeout(() => fs.writeFileSync('alive.txt', 'x'), 5000);
}
