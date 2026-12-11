const {app, BrowserWindow, ipcMain, Menu, dialog} = require('electron')
const path = require('path')
const fs = require('fs')
const { randomUUID } = require('crypto')
const { compressImageForUpload, profileAvatarFromFile } = require('../../backend/image_utils')

let mainWindow
function createWindow(){
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 900,
        show: false,
        resizable: true,
        icon: path.join(__dirname, '../assets/favicon.ico'),
        webPreferences: {
            nodeIntegration: true,
            nodeIntegrationInSubFrames: true,
            contextIsolation: false,
            // 观察页面需要加载本机保存的照片。
            webSecurity: false
        }
    })
    Menu.setApplicationMenu(null)
    mainWindow.loadFile(path.join(__dirname, '../html/app.html'))
    mainWindow.on('ready-to-show', ()=> mainWindow.show())
    mainWindow.on('close', ()=> mainWindow = null)
}
app.whenReady().then(()=>{
    createWindow()
})

// 子窗口统一走这个工厂，避免每处重复一份 BrowserWindow 样板配置
function createChildWindow({ parent = mainWindow, width, height, file, query, resizable = true, modal = false, webSecurity = false }) {
    const win = new BrowserWindow({
        width,
        height,
        parent,
        modal,
        resizable,
        show: false,
        icon: path.join(__dirname, '../assets/favicon.ico'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            webSecurity
        }
    })
    win.setMenu(null)
    win.loadFile(file, query ? { query } : undefined)
    win.on('ready-to-show', () => win.show())
    return win
}
ipcMain.handle('select-image', async (event, allowMultiple = false) => {
    const result = await dialog.showOpenDialog({
        title: '选择图片',
        filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png'] }],
        properties: ['openFile', allowMultiple ? 'multiSelections' : null].filter(Boolean)
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return allowMultiple ? result.filePaths : result.filePaths[0]
})
ipcMain.handle('save_cat_avatar_crop', async (_event, data) => {
    if (typeof data !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 1024 * 1024) throw new Error('头像格式无效')
    const { nativeImage } = require('electron')
    const image = nativeImage.createFromDataURL(data)
    const size = image.getSize()
    if (image.isEmpty() || size.width !== 512 || size.height !== 512) throw new Error('头像尺寸无效')
    const directory = path.join(app.getPath('userData'), 'cat-avatars')
    fs.mkdirSync(directory, { recursive: true })
    const target = path.join(directory, randomUUID() + '.jpg')
    fs.writeFileSync(target, image.toJPEG(90))
    return target
})

ipcMain.handle('select_profile_avatar', async event => {
    const options = { title: '选择个人头像', filters: [{ name: '头像图片', extensions: ['jpg', 'jpeg', 'png'] }], properties: ['openFile'] }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options))
    if (result.canceled || !result.filePaths.length) return null
    return profileAvatarFromFile(result.filePaths[0])
})

let recordsWin
ipcMain.handle('open_records', async()=>{
    if (recordsWin) {
        recordsWin.focus()
        return
    }
    recordsWin = createChildWindow({
        width: 1000,
        height: 800,
        parent: null,
        file: path.join(__dirname, '../html/records.html')
    })
    recordsWin.on('close', () => recordsWin = null)
})

let addRecordWin
ipcMain.handle('open_add_record_window', async (event) => {
    if (addRecordWin) { addRecordWin.focus(); return }
    const parentWindow = BrowserWindow.fromWebContents(event.sender) || mainWindow
    addRecordWin = createChildWindow({
        width: 480,
        height: 760,
        parent: parentWindow,
        modal: true,
        file: path.join(__dirname, '../html/add_record.html')
    })
    addRecordWin.on('close', () => addRecordWin = null)
})

let mapWin
ipcMain.handle('open_map_window', async (_event, target) => {
    const hasPosition = Number.isFinite(target?.lat) && Number.isFinite(target?.lng) &&
        Math.abs(target.lat) <= 90 && Math.abs(target.lng) <= 180
    if (mapWin) {
        mapWin.focus()
        if (hasPosition) {
            const contents = mapWin.webContents
            const locate = () => contents.send('locate-map-record', target)
            if (contents.isLoadingMainFrame()) contents.once('did-finish-load', locate)
            else locate()
        }
        return
    }
    // webSecurity: false 允许地图记录加载本地磁盘上的图片
    mapWin = createChildWindow({
        width: 1000,
        height: 800,
        parent: null,
        query: hasPosition ? { id: String(target.id ?? ''), lat: String(target.lat), lng: String(target.lng) } : undefined,
        file: path.join(__dirname, '../html/map.html')
    })
    mapWin.on('close', () => mapWin = null)
})

let loginWin
ipcMain.handle('open_login_window', async () => {
    if (loginWin) {
        loginWin.focus()
        return
    }
    loginWin = createChildWindow({
        width: 500,
        height: 600,
        parent: null,
        resizable: false,
        file: path.join(__dirname, '../html/login.html')
    })
    loginWin.on('close', () => loginWin = null)
})

if (process.env.MEOW_LOCAL_MODE === '1') {
    require('../../backend/local_handlers').installLocalHandlers({ ipcMain, app, dialog })
} else {
    require('../../backend/meow_api_client').installMeowApi({
        ipcMain, app, dialog, safeStorage: require('electron').safeStorage, compressImageForUpload
    })
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit()
    }
})
