const fs = require('fs')
const path = require('path')

function initializeLocalStore(userData) {
    const directory = path.join(userData, 'data')
    fs.mkdirSync(directory, { recursive: true })
    const files = {}
    for (const name of ['records', 'map_records', 'cats']) {
        const target = path.join(directory, `${name}.json`)
        if (!fs.existsSync(target)) {
            const template = path.join(__dirname, '../../data', `${name}.json`)
            fs.writeFileSync(target, fs.readFileSync(template), { flag: 'wx' })
        }
        files[name] = target
    }
    return files
}

module.exports = { initializeLocalStore }
