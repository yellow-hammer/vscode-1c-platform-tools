process.on('SIGTERM', () => console.error('term'));
console.log('ready');
// Даже при сломанной отмене тест не оставит процесс работать навсегда.
setTimeout(() => console.log('normal end'), 4000);
