const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { findRecordIndex } = require('./utils')
const { initializeLocalStore } = require('./local_store')
const { normalizeCat } = require('./cat_profile')
const { localProfile } = require('./user_profile')
const { campusDemoData } = require('./campus_demo')

function installLocalHandlers({ ipcMain, app, dialog }) {
    const userData = app.getPath('userData')
    const files = initializeLocalStore(userData)
    const profileFile = path.join(userData, 'observer-profile.json')
    const imageDir = path.join(userData, 'images')

    function read(file) {
        return JSON.parse(fs.readFileSync(file, 'utf8'))
    }

    function write(file, items) {
        fs.writeFileSync(file, JSON.stringify(items, null, 2))
    }

    function localizeImage(image) {
        if (!image || !fs.existsSync(image) || path.dirname(path.resolve(image)) === imageDir) return image
        fs.mkdirSync(imageDir, { recursive: true })
        const target = path.join(imageDir, randomUUID() + '_' + path.basename(image))
        fs.copyFileSync(image, target)
        return target
    }

    function localizeRecord(record) {
        const copy = { ...record }
        if (Array.isArray(copy.images)) copy.images = copy.images.map(localizeImage)
        if (copy.image) {
            const index = record.images?.indexOf(copy.image) ?? -1
            copy.image = index < 0 ? localizeImage(copy.image) : copy.images[index]
        }
        return copy
    }

    ipcMain.handle('ask_cat_assistant', async () => ({
        error: '寻猫小助手需要连接云端，本地模式下仍可使用地图和观察记录。'
    }))
    ipcMain.handle('get_public_observations', async () => { throw new Error('公开观察需要连接云端') })
    ipcMain.handle('get_record_interactions', async () => ({ likes: 0, comments: [], is_liked: false }))
    for (const channel of ['toggle_like', 'add_comment', 'delete_comment', 'is-cloud-enabled', 'is-social-enabled']) {
        ipcMain.handle(channel, async () => false)
    }
    ipcMain.handle('get-current-user', async () => null)
    for (const channel of ['auth-login', 'auth-register']) {
        ipcMain.handle(channel, async () => ({ success: false, error: '账号登录和注册需要云端模式' }))
    }
    ipcMain.handle('auth-logout', async () => ({ success: false }))
    ipcMain.handle('get_current_user_profile', async () => ({ ...localProfile(profileFile), avatar_editable: true }))
    ipcMain.handle('update_profile', async (_event, input) => {
        try { return { success: true, user: localProfile(profileFile, input) } }
        catch (error) { return { success: false, error: error.message } }
    })

    ipcMain.handle('get_records', async () => read(files.records))
    ipcMain.handle('get_own_map_records', async () => read(files.map_records))
    ipcMain.handle('get_map_records', async () => read(files.map_records).map(row => ({ ...row, is_mine: true })))
    for (const [name, file] of [['record', files.records], ['map_record', files.map_records]]) {
        ipcMain.handle('add_' + name, async (_event, record) => {
            const rows = read(file)
            const row = localizeRecord(record)
            if (name === 'record') row.id = randomUUID()
            rows.push(row)
            write(file, rows)
            return true
        })
        ipcMain.handle('update_' + name, async (_event, { id, index, record }) => {
            const rows = read(file)
            const i = findRecordIndex(rows, { id, index })
            if (i < 0) return false
            rows[i] = { ...rows[i], ...localizeRecord(record) }
            write(file, rows)
            return true
        })
        ipcMain.handle('delete_' + name, async (_event, key) => {
            const rows = read(file)
            const i = findRecordIndex(rows, key)
            if (i < 0) return false
            rows.splice(i, 1)
            write(file, rows)
            return true
        })
    }

    function catFields(input) {
        const cat = normalizeCat(input)
        if (cat.avatar && !cat.avatar.startsWith('builtin:')) cat.avatar = localizeImage(cat.avatar)
        return cat
    }
    ipcMain.handle('get_cats', async () => read(files.cats))
    ipcMain.handle('search_cats', async (_event, term) => {
        const query = String(term || '').trim().toLocaleLowerCase()
        const items = read(files.cats).filter(cat =>
            [cat.name, cat.id].some(value => String(value || '').toLocaleLowerCase().includes(query)))
        return { items: items.slice(0, 50), nextOffset: null }
    })
    ipcMain.handle('add_cat', async (_event, input) => {
        const cats = read(files.cats)
        const cat = { ...catFields(input), id: randomUUID(), created_at: new Date().toISOString() }
        cats.push(cat)
        write(files.cats, cats)
        return cat
    })
    ipcMain.handle('update_cat', async (_event, { id, cat }) => {
        const cats = read(files.cats)
        const i = findRecordIndex(cats, { id })
        if (i < 0) return false
        cats[i] = { ...cats[i], ...catFields(cat) }
        write(files.cats, cats)
        return true
    })
    ipcMain.handle('delete_cat', async (_event, id) => {
        const cats = read(files.cats)
        const i = findRecordIndex(cats, { id })
        if (i < 0) return false
        for (const file of [files.records, files.map_records]) {
            const rows = read(file)
            for (const row of rows) {
                if (String(row.cat_id) === String(id)) row.cat_id = null
            }
            write(file, rows)
        }
        cats.splice(i, 1)
        write(files.cats, cats)
        return true
    })

    ipcMain.handle('export_data', async () => {
        const now = new Date()
        const defaultName = `meowmeow-backup-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}.json`
        const { canceled, filePath } = await dialog.showSaveDialog({
            title: '导出数据备份',
            defaultPath: defaultName,
            filters: [{ name: 'JSON', extensions: ['json'] }]
        })
        if (canceled || !filePath) return { ok: false, message: '已取消导出' }

        const records = read(files.records)
        const mapRecords = read(files.map_records)
        const cats = read(files.cats)

        const payload = {
            app: 'meow-meow-map',
            version: 1,
            exported_at: now.toISOString(),
            records,
            map_records: mapRecords,
            cats
        }
        fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8')
        return { ok: true, message: `已导出 ${records.length} 条观察记录、${mapRecords.length} 条地图记录、${cats.length} 个档案` }
    })

    ipcMain.handle('import_data', async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog({
            title: '导入数据备份',
            filters: [{ name: 'JSON', extensions: ['json'] }],
            properties: ['openFile']
        })
        if (canceled || filePaths.length === 0) return { ok: false, message: '已取消导入' }

        let payload
        try {
            payload = JSON.parse(fs.readFileSync(filePaths[0], 'utf-8'))
        } catch (e) {
            return { ok: false, message: '文件解析失败：' + e.message }
        }
        if (!payload || (!payload.records && !payload.map_records && !payload.cats)) {
            return { ok: false, message: '这不是有效的喵喵地图备份文件' }
        }

        const records = Array.isArray(payload.records) ? payload.records : []
        const mapRecords = Array.isArray(payload.map_records) ? payload.map_records : []
        const cats = Array.isArray(payload.cats) ? payload.cats : []

        const mergeByIdOrContent = (existingList, incomingList) => {
            const seen = new Set()
            for (const item of existingList) {
                seen.add(item.id !== undefined ? `id:${item.id}` : `c:${JSON.stringify(item)}`)
            }
            let added = 0
            for (const item of incomingList) {
                const key = item.id !== undefined ? `id:${item.id}` : `c:${JSON.stringify(item)}`
                if (seen.has(key)) continue
                seen.add(key)
                existingList.push(item)
                added++
            }
            return added
        }

        const localRecords = read(files.records)
        const localMap = read(files.map_records)
        const localCats = read(files.cats)

        const addedRecords = mergeByIdOrContent(localRecords, records)
        const addedMap = mergeByIdOrContent(localMap, mapRecords)
        const addedCats = mergeByIdOrContent(localCats, cats)

        write(files.records, localRecords)
        write(files.map_records, localMap)
        write(files.cats, localCats)
        return { ok: true, message: `已合并导入 ${addedRecords} 条观察记录、${addedMap} 条地图记录、${addedCats} 个档案（重复数据已跳过）` }
    })

    ipcMain.handle('seed_campus_demo', async () => {
        const demo = campusDemoData()
        const cats = read(files.cats)
        const records = read(files.map_records)
        const catIds = new Set(cats.map(row => row.id)), recordIds = new Set(records.map(row => row.id))
        cats.push(...demo.cats.filter(row => !catIds.has(row.id)))
        const missing = demo.records.filter(row => !recordIds.has(row.id))
        records.push(...missing)
        write(files.cats, cats)
        write(files.map_records, records)
        return { added: missing.length, total: demo.records.length, campuses: demo.campuses.length }
    })
}

module.exports = { installLocalHandlers }
