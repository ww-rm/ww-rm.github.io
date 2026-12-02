/// <reference path="../../themes/next-custom/source/js/third-party/spine38/spine-webgl.d.ts" />

const CANVAS_SIZE = 4096
const FRAME_INTERVAL = 1000 / 60;
const MAX_FRAME_DELTA = 0.1;
const BGCOLOR_DARK = [0.17, 0.26, 0.44, 1];
const BGCOLOR_LIGHT = [0.55, 0.77, 0.86, 1];

/** @type {Object<string, {shipName: string, shipChName: string, skinChName: string, prefix: string, spines: Array<Object>}>} */
let ASSET_MAPPING = null;
let ASSET_PREFIX = "/azurlane_spinepainting/";
let DEFAULT_SKIN = "buli_super";

/** @type {HTMLCanvasElement} */
let canvas = document.getElementById("canvas-spine");

/** @type {HTMLSelectElement} */
let animationSelect = document.getElementById("animation-select");

/** @type {RenderingContext} */
let context = null;
let shader = null;
let batcher = null;
let renderer = null;
let mvp = new spine.webgl.Matrix4();

/** @type {Object<string, spine.webgl.AssetManager>} */
let assetsCache = Object.create(null);
let assetStates = Object.create(null);
let readySkinCache = Object.create(null);

let spineObjects = [];
let lastFrameTime = null;
let loadTask = null;
let requestedSkinName = null;
let committedSkinName = null;
let shareIconResetTimer = null;
let renderStopped = false;

let mvpScale = 1;
let mvpTranslationX = 0;
let mvpTranslationY = 0;
let mvpX = 0;
let mvpY = 0;
let mvpW = CANVAS_SIZE;
let mvpH = CANVAS_SIZE;

let dragSrc = null; // 记录拖放源点
let pinchDistance = null; // 记录双指缩放距离

/** 计算骨骼包围盒 */
function calculateBounds(skeleton) {
    skeleton.setToSetupPose();
    skeleton.updateWorldTransform();
    let offset = new spine.Vector2();
    let size = new spine.Vector2();
    skeleton.getBounds(offset, size, []);
    return { offset: offset, size: size };
}

/** 创建 Spine 对象 */
function createSpineObject(skelFileData, atlasFileData, textureLoader, scale = 1) {
    let atlas = new spine.TextureAtlas(atlasFileData, textureLoader);
    let skeletonBinary = new spine.SkeletonBinary(new spine.AtlasAttachmentLoader(atlas));
    skeletonBinary.scale = scale; // 部分存在不同缩放

    let skeletonData = skeletonBinary.readSkeletonData(skelFileData);
    let animationNames = skeletonData.animations.map(e => e.name);

    let skeleton = new spine.Skeleton(skeletonData);
    let bounds = calculateBounds(skeleton);
    let animationState = new spine.AnimationState(new spine.AnimationStateData(skeleton.data));

    return {
        skeleton: skeleton,
        state: animationState,
        bounds: bounds,
        animations: animationNames,
        renderError: null
    };
}

/** 重置显示位置 */
function resize() {
    let offsetX = spineObjects.length ? Math.min(...spineObjects.map(e => e.bounds.offset.x)) : 0;
    let offsetY = spineObjects.length ? Math.min(...spineObjects.map(e => e.bounds.offset.y)) : 0;
    let maxX = spineObjects.length
        ? Math.max(...spineObjects.map(e => e.bounds.offset.x + e.bounds.size.x))
        : canvas.width;
    let maxY = spineObjects.length
        ? Math.max(...spineObjects.map(e => e.bounds.offset.y + e.bounds.size.y))
        : canvas.height;
    let sizeX = maxX - offsetX;
    let sizeY = maxY - offsetY;
    let centerX = offsetX + sizeX / 2;
    let centerY = offsetY + sizeY / 2;
    let scale = Math.max(sizeX / canvas.width, sizeY / canvas.height);

    mvpW = canvas.width * scale;
    mvpH = canvas.height * scale;
    mvpX = centerX - mvpW / 2;
    mvpY = centerY - mvpH / 2;

    console.log("resize: ", mvpX, mvpY, mvpW, mvpH);
    mvp.ortho2d(mvpX, mvpY, mvpW, mvpH);

    mvpScale = 1;
    mvpTranslationX = 0;
    mvpTranslationY = 0;
}

/** 更新视图 */
function updateMvp() {
    // 先平移再中心缩放
    let centerX = mvpX + mvpW / 2 - mvpTranslationX;
    let centerY = mvpY + mvpH / 2 - mvpTranslationY;
    let w = mvpW / mvpScale;
    let h = mvpH / mvpScale;
    let x = centerX - w / 2;
    let y = centerY - h / 2;

    console.debug("updateMvp: ", x, y, w, h);
    mvp.ortho2d(x, y, w, h);
}

/** 渲染循环 */
function render(timestamp) {
    if (renderStopped) return;
    try {
        if (lastFrameTime === null) {
            lastFrameTime = timestamp - FRAME_INTERVAL;
        }
        let elapsed = timestamp - lastFrameTime;
        if (elapsed < FRAME_INTERVAL) return;
        lastFrameTime = timestamp;
        let delta = Math.min(elapsed / 1000, MAX_FRAME_DELTA);

        context.clear(context.COLOR_BUFFER_BIT);

        // 对象按无后缀、M、T、B 从上到下排列；倒序绘制以先渲染底层。
        for (let i = spineObjects.length - 1; i >= 0; i--) {
            let obj = spineObjects[i];
            if (obj.renderError) continue;

            let batchStarted = false;
            shader.bind();
            try {
                obj.state.update(delta);
                obj.state.apply(obj.skeleton);
                obj.skeleton.updateWorldTransform();

                shader.setUniformi(spine.webgl.Shader.SAMPLER, 0);
                shader.setUniform4x4f(spine.webgl.Shader.MVP_MATRIX, mvp.values);

                batcher.begin(shader);
                batchStarted = true;
                renderer.draw(batcher, obj.skeleton);
            } catch (error) {
                obj.renderError = error;
                console.error("Spine 渲染失败:", error);
                if (requestedSkinName === committedSkinName) {
                    document.getElementById("current-loading").textContent =
                        "Spine 渲染异常，已停止该骨骼的渲染";
                }
            } finally {
                try {
                    if (batchStarted) batcher.end();
                } finally {
                    shader.unbind();
                }
            }
        }
    } catch (error) {
        renderStopped = true;
        console.error("渲染循环发生错误:", error);
        document.getElementById("current-loading").textContent = "渲染发生错误，动画已停止";
    } finally {
        if (!renderStopped) requestAnimationFrame(render);
    }
}

function addLoadingError(state, path, message) {
    state.errors[path] = message;
    console.error("资源加载失败:", path, message);
}

function compareAlphabetically(a, b) {
    return a.localeCompare(b, "zh-CN", { sensitivity: "base" }) || a.localeCompare(b);
}

function getSpineLayerOrder(skelName) {
    const name = skelName.replace(/\.[^.]+$/, "");
    const match = name.match(/_?([MTB])\d*$/i);
    if (!match) return 0;

    return { M: 1, T: 2, B: 3 }[match[1].toUpperCase()];
}

function getSkinDisplayName(skinName) {
    const skin = ASSET_MAPPING[skinName];
    return skin.skinChName === skin.shipChName
        ? skin.shipChName
        : `${skin.shipChName}_${skin.skinChName}`;
}

/** 加载指定皮肤资源 */
function loadSkin(skinName) {
    if (!context) return;
    const skinMeta = ASSET_MAPPING[skinName];
    if (!skinMeta) {
        console.error(skinName, "not found");
        document.getElementById("current-loading").textContent = "未找到该皮肤资源";
        return;
    }
    if (skinName === requestedSkinName && loadTask && !readySkinCache[skinName]) return;

    const skinDisplayName = getSkinDisplayName(skinName);

    if (loadTask) {
        clearInterval(loadTask);
        loadTask = null;
    }
    requestedSkinName = skinName;

    let manager = assetsCache[skinName];
    if (!manager) {
        manager = assetsCache[skinName] = new spine.webgl.AssetManager(context);
    }
    let state = assetStates[skinName];
    if (!state) {
        state = assetStates[skinName] = { statuses: Object.create(null), errors: Object.create(null) };
    }

    const resources = [];
    const resourcePaths = new Set();
    skinMeta.spines.forEach(spineData => {
        const spineResources = [
            { path: spineData.skelUrl, load: (path, success, error) => manager.loadBinary(path, success, error) },
            { path: spineData.atlasUrl, load: (path, success, error) => manager.loadText(path, success, error) }
        ];
        spineData.pageUrls.forEach(path => {
            spineResources.push({ path: path, load: (url, success, error) => manager.loadTexture(url, success, error) });
        });

        spineResources.forEach(resource => {
            if (resourcePaths.has(resource.path)) return;
            resourcePaths.add(resource.path);
            resources.push(resource);
        });
    });

    resources.forEach(resource => {
        if (manager.get(resource.path)) {
            state.statuses[resource.path] = "loaded";
            return;
        }
        if (state.statuses[resource.path] === "pending") return;

        state.statuses[resource.path] = "pending";
        delete state.errors[resource.path];
        try {
            resource.load(resource.path, () => {
                state.statuses[resource.path] = "loaded";
            }, (path, message) => {
                state.statuses[resource.path] = "error";
                addLoadingError(state, path, message);
            });
        } catch (error) {
            state.statuses[resource.path] = "error";
            addLoadingError(state, resource.path, error.message || error);
        }
    });

    document.getElementById("current-loading").textContent =
        `正在准备资源: ${skinDisplayName}`;

    const finishLoading = () => {
        const loadedSpines = [];
        const orderedSpines = skinMeta.spines
            .map((spineData, index) => ({ spineData: spineData, index: index }))
            .sort((a, b) =>
                getSpineLayerOrder(a.spineData.skelName) - getSpineLayerOrder(b.spineData.skelName) ||
                a.index - b.index
            );
        orderedSpines.forEach(({ spineData, index }) => {
            let skelFileData = manager.get(spineData.skelUrl);
            let atlasFileData = manager.get(spineData.atlasUrl);
            const texturesLoaded = spineData.pageUrls.every(path => manager.get(path));
            if (!skelFileData || !atlasFileData || !texturesLoaded) return;

            let textureLoader = path => manager.get(skinMeta.prefix + path);
            try {
                let spObj = createSpineObject(
                    skelFileData,
                    atlasFileData,
                    textureLoader,
                    spineData.scale || 1
                );
                loadedSpines.push(spObj);
            } catch (error) {
                addLoadingError(state, spineData.skelUrl, error.message || error);
                console.error(skinName, index, "load failed.", error);
            }
        });

        if (loadedSpines.length === 0) {
            const errorCount = Object.keys(state.errors).length;
            document.getElementById("current-loading").textContent =
                `加载失败: ${skinDisplayName} (${errorCount || "骨骼资源无效"})`;
            return;
        }

        const errorCount = Object.keys(state.errors).length;
        readySkinCache[skinName] = { spineObjects: loadedSpines, errorCount: errorCount };
        commitSkin(skinName);
    };

    if (manager.isLoadingComplete()) {
        finishLoading();
        return;
    }

    loadTask = setInterval(function () {
        if (requestedSkinName !== skinName) return;
        if (!manager.isLoadingComplete()) {
            let completed = resources.filter(resource =>
                state.statuses[resource.path] === "loaded" || state.statuses[resource.path] === "error"
            ).length;
            let progress = manager.getLoadProgress();
            let loadedMb = (progress.loaded / 1048576).toFixed(2);
            let totalMb = (progress.total / 1048576).toFixed(2);
            document.getElementById("current-loading").textContent =
                `正在加载 ${skinDisplayName} (${completed}/${resources.length}项, ${loadedMb}/${totalMb}MB)`;
            return;
        }

        clearInterval(loadTask);
        loadTask = null;
        finishLoading();
    }, 100);
}

function commitSkin(skinName) {
    const skinMeta = ASSET_MAPPING[skinName];
    const readySkin = readySkinCache[skinName];
    if (!skinMeta || !readySkin) return;

    spineObjects = readySkin.spineObjects;
    committedSkinName = skinName;
    resize();
    setAnimationList();
    document.getElementById("current-skinname").textContent = getSkinDisplayName(skinName);

    if (readySkin.errorCount > 0) {
        document.getElementById("current-loading").textContent =
            `已加载 ${getSkinDisplayName(skinName)}，但有 ${readySkin.errorCount} 项资源异常`;
    } else {
        document.getElementById("current-loading").textContent = "";
    }
}

function requestSkin(skinName) {
    if (readySkinCache[skinName]) {
        if (loadTask) {
            clearInterval(loadTask);
            loadTask = null;
        }
        requestedSkinName = skinName;
        commitSkin(skinName);
        return;
    }
    loadSkin(skinName);
}

/** 皮肤列表点击事件 */
function changeSkinHandler(event) {
    requestSkin(event.currentTarget.getAttribute("data-key"));
}

function createShareUrl(skinName) {
    const url = new URL(window.location.href);
    url.searchParams.set("s", skinName);
    return url.toString();
}

async function copyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch (error) {
            console.warn("Clipboard API 复制失败，尝试备用方式:", error);
        }
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.top = `${window.scrollY}px`;
    textarea.style.position = "absolute";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    textarea.readOnly = false;

    let copied = false;
    try {
        copied = document.execCommand("copy");
    } finally {
        textarea.blur();
        document.getElementById("share-preview").blur();
        document.body.removeChild(textarea);
    }

    if (!copied) {
        throw new Error("浏览器未能复制链接");
    }
}

async function sharePreviewHandler() {
    if (!committedSkinName) return;

    try {
        await copyTextToClipboard(createShareUrl(committedSkinName));
        const icon = document.querySelector("#share-preview i");
        icon.className = "fa-regular fa-check";
        if (shareIconResetTimer) clearTimeout(shareIconResetTimer);
        shareIconResetTimer = setTimeout(() => {
            icon.className = "fa-regular fa-share";
            shareIconResetTimer = null;
        }, 1000);
    } catch (error) {
        console.error("复制预览链接失败:", error);
    }
}

/** canvas 缩放事件 */
function canvasWheelHandler(event) {
    event.preventDefault();
    let scale = mvpScale * (1 - event.deltaY / 500);
    mvpScale = Math.max(Math.min(scale, 100), 0.1);
    updateMvp();
}

/** canvas 鼠标按下事件 */
function canvasMouseDown(event) {
    if (!(event.buttons & 1)) return;
    dragSrc = { x: event.clientX, y: event.clientY };
}

/** canvas 鼠标移动事件 */
function canvasMouseMove(event) {
    if (!(event.buttons & 1) || !dragSrc) return;

    let deltaX = event.clientX - dragSrc.x;
    let deltaY = -(event.clientY - dragSrc.y);

    let scaleX = (mvpW / canvas.clientWidth) / mvpScale;
    let scaleY = (mvpH / canvas.clientHeight) / mvpScale;

    mvpTranslationX += deltaX * scaleX;
    mvpTranslationY += deltaY * scaleY;
    updateMvp();

    dragSrc = { x: event.clientX, y: event.clientY };
}

/** canvas 鼠标释放事件 */
function canvasMouseUp(event) {
    dragSrc = null;
}

/** 获取两点之间的距离 */
function getDistance(touches) {
    let dx = touches[0].clientX - touches[1].clientX;
    let dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
}

/** canvas 触摸开始事件 */
function canvasTouchStart(event) {
    if (event.touches.length === 1) {
        // 单指拖动
        dragSrc = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    } else if (event.touches.length === 2) {
        // 双指缩放
        pinchDistance = getDistance(event.touches);
    }
}

/** canvas 触摸移动事件 */
function canvasTouchMove(event) {
    event.preventDefault();

    if (event.touches.length === 2 && pinchDistance) {
        // 处理双指缩放
        let newDistance = getDistance(event.touches);
        let scale = mvpScale * (newDistance / pinchDistance);
        mvpScale = Math.max(Math.min(scale, 100), 0.1);
        updateMvp();
        pinchDistance = newDistance; // 更新初始距离
    } else if (event.touches.length === 1 && dragSrc) {
        // 处理单指拖动
        let deltaX = event.touches[0].clientX - dragSrc.x;
        let deltaY = -(event.touches[0].clientY - dragSrc.y);

        let scaleX = (mvpW / canvas.clientWidth) / mvpScale;
        let scaleY = (mvpH / canvas.clientHeight) / mvpScale;

        mvpTranslationX += deltaX * scaleX;
        mvpTranslationY += deltaY * scaleY;
        updateMvp();

        dragSrc = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    }
}

/** canvas 触摸释放事件 */
function canvasTouchEnd(event) {
    if (event.touches.length < 2) {
        pinchDistance = null;
    }
    if (event.touches.length < 1) {
        dragSrc = null;
    }
}

/** 设置播放动画 */
function setAnimation(name) {
    spineObjects.forEach(e => {
        if (e.animations.includes(name)) {
            e.state.setAnimation(0, name, true);
        } else {
            console.log("Animation not found", name, e);
        }
    })
}

/** 设置动画列表 */
function setAnimationList() {
    animationSelect.innerHTML = "";
    if (spineObjects.length <= 0) return;

    let animationNames = [...new Set(spineObjects.flatMap(spineObject => spineObject.animations))];
    if (animationNames.length === 0) return;
    let sortedAnimationNames = animationNames.slice().sort(compareAlphabetically);

    sortedAnimationNames.forEach(name => {
        let option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        animationSelect.appendChild(option);
    });

    let initAnimation = animationNames[animationNames.length - 1];
    if (animationNames.includes("normal")) {
        initAnimation = "normal";
    } else if (animationNames.includes("idle")) {
        initAnimation = "idle";
    }
    setAnimation(initAnimation);
    animationSelect.value = initAnimation;
}

/** 选择动画事件 */
function animationSelectChange(event) {
    setAnimation(event.target.value);
}

/** 设置画布背景色 */
function setBackgroundColor(color) {
    if (color == "dark") {
        context.clearColor(...BGCOLOR_DARK);
        document.querySelector('input[name="bgcolor"][value="dark"]').checked = true;
    } else {
        context.clearColor(...BGCOLOR_LIGHT);
        document.querySelector('input[name="bgcolor"][value="light"]').checked = true;
    }
}

/** 背景色设置事件 */
function backgroundColorChange(event) {
    let value = document.querySelector('input[name="bgcolor"]:checked').value;
    setBackgroundColor(value);
}

/** 皮肤列表筛选事件 */
function filterSkinInputChange(event) {
    const text = event.target.value.trim();
    const links = Array.from(document.getElementById("skinnames-container").querySelectorAll("a"));
    const query = text.toLocaleLowerCase("zh-CN");
    const chineseMatches = new Set(links.filter(link =>
        link.getAttribute("data-display-name").toLocaleLowerCase("zh-CN").includes(query)
    ));

    links.forEach(link => {
        const displayName = link.getAttribute("data-display-name");
        const matches = !text || (chineseMatches.size > 0
            ? chineseMatches.has(link)
            : link.getAttribute("data-key").toLocaleLowerCase("zh-CN").includes(query));
        link.style.display = matches ? "" : "none";
        link.textContent = "";

        if (!matches || !text || chineseMatches.size === 0) {
            link.textContent = displayName;
            return;
        }

        const lowerName = displayName.toLocaleLowerCase("zh-CN");
        let start = 0;
        let matchIndex = lowerName.indexOf(query, start);
        while (matchIndex !== -1) {
            link.appendChild(document.createTextNode(displayName.slice(start, matchIndex)));
            const highlight = document.createElement("span");
            highlight.className = "skin-match";
            highlight.textContent = displayName.slice(matchIndex, matchIndex + text.length);
            link.appendChild(highlight);
            start = matchIndex + text.length;
            matchIndex = lowerName.indexOf(query, start);
        }
        link.appendChild(document.createTextNode(displayName.slice(start)));
    });
}

function normalizeAssetPrefix(prefix) {
    let normalized = prefix.trim().replace(/\/+$/, "");
    return normalized + "/";
}

function createAssetMapping(indexData) {
    if (!indexData || typeof indexData !== "object" || Array.isArray(indexData)) {
        throw new Error("皮肤索引格式无效");
    }

    const mapping = Object.create(null);
    for (const [shipName, shipData] of Object.entries(indexData)) {
        if (!shipData || typeof shipData.chName !== "string" ||
            !shipData.skins || typeof shipData.skins !== "object" || Array.isArray(shipData.skins)) {
            console.warn("跳过格式无效的舰船索引:", shipName);
            continue;
        }

        for (const [skinName, skinData] of Object.entries(shipData.skins)) {
            if (!skinData || typeof skinData.chName !== "string" || !Array.isArray(skinData.spines)) {
                console.warn("跳过格式无效的皮肤索引:", shipName, skinName);
                continue;
            }

            const spines = skinData.spines.filter(spineData => {
                const valid = spineData && typeof spineData.skelName === "string" &&
                    typeof spineData.atlasName === "string" && Array.isArray(spineData.pages) &&
                    spineData.pages.every(page => typeof page === "string");
                if (!valid) {
                    console.warn("跳过格式无效的 Spine 索引:", shipName, skinName, spineData);
                    return false;
                }
                return !spineData.skelName.split(".")[0].endsWith("_hx");
            }).map(spineData => Object.assign({}, spineData));

            if (spines.length === 0) {
                console.warn("跳过没有可预览 Spine 的皮肤:", shipName, skinName);
                continue;
            }

            mapping[skinName] = {
                shipName: shipName,
                shipChName: shipData.chName,
                skinChName: skinData.chName,
                spines: spines
            };
        }
    }

    if (Object.keys(mapping).length === 0) {
        throw new Error("索引中没有可用的皮肤资源");
    }
    return mapping;
}

async function init() {
    let params = new URLSearchParams(window.location.search);

    // 处理参数 p
    if (params.get("p")) {
        ASSET_PREFIX = normalizeAssetPrefix(params.get("p"));
        console.log("Use another asset prefix:", ASSET_PREFIX);
    }

    const loadingMessage = document.getElementById("current-loading");
    loadingMessage.textContent = "正在读取皮肤索引...";
    try {
        const response = await fetch(ASSET_PREFIX + "index.json");
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        ASSET_MAPPING = createAssetMapping(await response.json());

        // 处理参数 s
        let altDefaultSkin = params.get("s");
        if (altDefaultSkin && ASSET_MAPPING[altDefaultSkin]) {
            console.log("Use another default skin:", altDefaultSkin);
            DEFAULT_SKIN = altDefaultSkin;
        }

        main();
    } catch (error) {
        console.error("皮肤索引加载失败:", error);
        loadingMessage.textContent = "皮肤信息加载失败，请检查索引地址或网络连接";
    }
}

function main() {
    // 生成皮肤 url
    for (const [skinName, skin] of Object.entries(ASSET_MAPPING)) {
        const prefix = `${ASSET_PREFIX}${skin.shipName}/${skinName}/`;
        skin.prefix = prefix;
        for (const spineData of skin.spines) {
            spineData.skelUrl = prefix + spineData.skelName;
            spineData.atlasUrl = prefix + spineData.atlasName;
            spineData.pageUrls = spineData.pages.map(page => prefix + page);
        }
    }

    // 生成按中文显示名排序的皮肤列表
    let container = document.getElementById("skinnames-container");
    const skinEntries = Object.keys(ASSET_MAPPING).map(key => ({
        key: key,
        displayName: getSkinDisplayName(key)
    })).sort((a, b) =>
        compareAlphabetically(a.displayName, b.displayName) || a.key.localeCompare(b.key)
    );
    for (let entry of skinEntries) {
        let link = document.createElement("a");
        link.href = "javascript:void(0);";
        link.textContent = entry.displayName;
        link.title = entry.key;
        link.setAttribute("data-display-name", entry.displayName);
        link.setAttribute("data-key", entry.key);
        link.onclick = changeSkinHandler;
        container.appendChild(link);
    }

    // 添加筛选高亮
    document.getElementById("filter-skin-input").oninput = filterSkinInputChange;

    // 创建绘图资源
    let config = { alpha: false };
    context = canvas.getContext("webgl", config) || canvas.getContext("experimental-webgl", config);
    if (!context) {
        console.error("WebGL 加载失败");
        document.getElementById("current-loading").textContent = "WebGL 初始化失败，无法预览动画";
        return;
    }
    try {
        shader = spine.webgl.Shader.newTwoColoredTextured(context);
        batcher = new spine.webgl.PolygonBatcher(context);
        renderer = new spine.webgl.SkeletonRenderer(context);
    }
    catch (error) {
        console.error("Spine 渲染器初始化失败:", error);
        document.getElementById("current-loading").textContent = "Spine 渲染器初始化失败";
        return;
    }

    // 设置绘图基本参数
    canvas.height = canvas.width = CANVAS_SIZE;
    setBackgroundColor("light");
    context.viewport(0, 0, canvas.width, canvas.height);
    renderer.premultipliedAlpha = true; // 碧蓝的东西默认是有 PMA 的

    // 交互事件绑定
    canvas.onwheel = canvasWheelHandler;
    canvas.onmousedown = canvasMouseDown;
    canvas.onmousemove = canvasMouseMove;
    canvas.onmouseup = canvasMouseUp;
    canvas.onmouseleave = canvasMouseUp;
    canvas.ontouchstart = canvasTouchStart;
    canvas.ontouchmove = canvasTouchMove;
    canvas.ontouchend = canvasTouchEnd;

    // 控制面板事件绑定
    animationSelect.onchange = animationSelectChange;
    document.getElementById("share-preview").onclick = sharePreviewHandler;
    document.getElementsByName("bgcolor").forEach((radio) => {
        radio.onchange = backgroundColorChange;
    })

    // 加载一个默认皮肤
    const defaultSkin = ASSET_MAPPING[DEFAULT_SKIN] ? DEFAULT_SKIN : Object.keys(ASSET_MAPPING).sort()[0];
    committedSkinName = defaultSkin;
    document.getElementById("current-skinname").textContent = getSkinDisplayName(defaultSkin);
    requestSkin(defaultSkin);
    render();
}

(function () { init(); }());
