---
title: 碧蓝航线动态立绘在线预览
type: azurlane-spinepainting
---

{% note info **点击展开使用说明** %}

**使用方法**

- 页面分两部分, 第一部分是舰船列表, 第二部分是预览和选择界面
- 在下方皮肤列表中点击想要预览的动态皮肤, 等待资源加载完毕后即可查看预览
- 可以使用筛选功能或者 `Ctrl-F` 来查找对应舰娘名以及皮肤名

**注意事项**

- 游戏内资源体积较大, 建议科学上网进行加载, 否则可能点击链接之后需要**非常长的加载时间**
- 所有资源均可在仓库 [azurlane_spinepainting](https://github.com/ww-rm/azurlane_spinepainting) 内进行查看和下载
- 网页功能性能有限, 推荐使用本地工具 [SpineViewer](https://github.com/ww-rm/SpineViewer) 进行查看, 可以导出素材和设置动态桌面壁纸

{% endnote %}

{% raw %}
<link rel="stylesheet" href="index.css">
{% endraw %}

## 皮肤列表 (点击名称切换预览)

{% raw %}
<div class="filter-skin">
    <label for="filter-skin-input">筛选:</label>
    <input type="text" id="filter-skin-input" placeholder="输入中文名称或皮肤 key">
</div>
<div id="skinnames-container"></div>
{% endraw %}

## 预览界面 (支持缩放拖动)

{% raw %}
<div class="control-panel">
    <div class="control-item">
        <button type="button" id="share-preview" class="share-preview-button"
                title="复制当前预览链接" aria-label="复制当前预览链接">
            <span class="share-icon" aria-hidden="true">
                <span class="share-icon-line share-icon-line-top"></span>
                <span class="share-icon-line share-icon-line-bottom"></span>
                <span class="share-icon-node share-icon-node-left"></span>
                <span class="share-icon-node share-icon-node-top"></span>
                <span class="share-icon-node share-icon-node-bottom"></span>
            </span>
        </button>
        <label>当前预览:</label>
        <span id="current-skinname">无</span>
        <span id="share-status" aria-live="polite"></span>
    </div>
    <div class="control-item">
        <label>动画设置:</label>
        <select id="animation-select"></select>
    </div>
    <div class="control-item">
        <label>背景设置:</label>
        <input type="radio" id="bgcolor-light" name="bgcolor" value="light">
        <label for="bgcolor-light">浅色</label>
        <input type="radio" id="bgcolor-dark" name="bgcolor" value="dark">
        <label for="bgcolor-dark">深色</label>
    </div>
    <div class="control-item">
        <span id="current-loading"></span>
    </div>
</div>
<canvas id="canvas-spine"></canvas>
{% endraw %}

{% raw %}
<script src="/js/third-party/spine38/spine-webgl.js"></script>
<script src="index.js"></script>
{% endraw %}

## 本地辅助工具

~~推销一下自己的项目~~

所有资源均可在仓库 [azurlane_spinepainting](https://github.com/ww-rm/azurlane_spinepainting) 内进行查看和下载.

开源项目 [SpineViewer](https://github.com/ww-rm/SpineViewer), 是一个 Windows 平台下的简单易用的 Spine 动画预览和导出软件, 支持多版本多骨骼, 解压即用, 欢迎下载体验.
