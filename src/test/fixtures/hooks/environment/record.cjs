const fs = require('node:fs');

const { SOURCE, STAGE, VRUNNER_PHASE, VRUNNER_EXIT_CODE } = process.env;
fs.appendFileSync('steps', [SOURCE, STAGE, VRUNNER_PHASE, VRUNNER_EXIT_CODE].join(':') + ';');
