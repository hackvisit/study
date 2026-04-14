<template>
    <div id="earth" :style="{
        'margin': '0 auto',
        'width': '100%',
        'height': windowHeight
    }
        "></div>
    <div style="position: absolute; top: 20px; left: 30px; ">
        <SearchShip />
    </div>
    <div v-if="selectedMmsi" class="ship-info-panel" :style="shipInfoPanelStyle">
        <button class="ship-info-close" @click="(() => { selectedMmsi = ''; selectedClockTime = ''; })()">×</button>
        <ShipInfo :mmsi="selectedMmsi" :selected-time="selectedClockTime" />
    </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref, provide } from 'vue';
import {
    Ion,
    Viewer,
    UrlTemplateImageryProvider,
    SceneMode,
    JulianDate,
    ClockRange,
    ClockStep,
    Rectangle,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    defined
} from 'cesium';
import "cesium/Build/Cesium/Widgets/widgets.css";
import SearchShip from './searchShip.vue';
import ShipInfo from './ShipInfo.vue';
import ShipEntityMan from '@/module/shipEntityMan';
import { getAisPoints, getStartEndTime } from '@/api/ais';

// Cesium 在线服务 token（地形/影像等服务鉴权）
Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiJkYzgxZTMxMy0zZGY1LTRiMmMtYjVlZC1lNTYwNmE1YjQxMDQiLCJpZCI6MTgwMzg4LCJpYXQiOjE3Mzc0NTEzNTl9.aSha003T-JUXZEXChQSAV-ZzKDoF5Be-J52qLqH3XYI';
window.CESIUM_BASE_URL = '/cesium/';

const windowHeight = ref(window.innerHeight + 'px');
let viewer = null;
let removeOnTickListener = null;
let clickHandler = null;
let isLoadingTracks = false;
let lastFetchSimTimeMs = null;
const REFRESH_SIM_SECONDS = 25 * 60 * 365;
let shipEntityMan = null;
const selectedMmsi = ref('');
const selectedClockTime = ref('');
provide('shipEntityMan', {
    createTrip: (...args) => shipEntityMan?.createTrip?.(...args),
    flyToTrip: (...args) => shipEntityMan?.flyToTrip?.(...args)
});
const shipInfoPanelStyle = {
    position: 'absolute',
    top: '80px',
    right: '24px',
    zIndex: 20,
    minWidth: '300px',
    maxWidth: '380px',
    background: 'rgba(12, 20, 31, 0.88)',
    color: '#fff',
    border: '1px solid rgba(255,255,255,0.2)',
    borderRadius: '10px',
    padding: '14px 14px 10px 14px',
    boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
    backdropFilter: 'blur(2px)'
};

// 相机高度低于该值时，切换为“长三角形”船舶符号
const SHIP_DETAIL_HEIGHT = 100000;

// 初始视角：美国区域（含美国本土大范围）
const INITIAL_VIEW_RECT = Rectangle.fromDegrees(-130, 22, -65, 52);

function setupShipPickHandler() {
    clickHandler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    clickHandler.setInputAction((movement) => {
        const picked = viewer.scene.pick(movement.position);
        if (!defined(picked) || !picked.id) return;

        const pickedEntity = picked.id;
        const currentTime = viewer.clock.currentTime;
        const currentHeight = viewer.camera.positionCartographic.height;

        // 只在“三角形 billboard 可见”时允许点击，避免点符号阶段误触
        const ddc = pickedEntity?.billboard?.distanceDisplayCondition?.getValue?.(currentTime);
        if (ddc) {
            const inRange = currentHeight >= ddc.near && currentHeight <= ddc.far;
            if (!inRange) return;
        } else if (currentHeight > SHIP_DETAIL_HEIGHT) {
            // 兜底：若没有 distanceDisplayCondition，沿用阈值判断
            return;
        }

        const mmsi = pickedEntity?.properties?.mmsi?.getValue?.(currentTime);
        if (!mmsi) return;

        const mmsiStr = String(mmsi);
        const pickedTimeStr = JulianDate.toDate(currentTime).toISOString().slice(0, 19).replace('T', ' ');
        console.log("pickedTimeStr", pickedTimeStr); 
        selectedClockTime.value = pickedTimeStr;
        if (selectedMmsi.value === mmsiStr) return;
        selectedMmsi.value = mmsiStr;
    }, ScreenSpaceEventType.LEFT_CLICK);
}

function mapRecordToManagerPoints(record) {
    const mmsi = String(record?.ship_id || '').trim();
    if (!mmsi) return [];

    const tripStart = record?.trip_start_time;
    const tripEnd = record?.trip_end_time;
    const points = Array.isArray(record?.points) ? record.points : [];

    return points.map((p) => ({
        mmsi,
        longitude: Number(p?.longitude),
        latitude: Number(p?.latitude),
        cog: Number(p?.cog),
        time: p?.base_date_time,
        tripStartTime: tripStart,
        tripEndTime: tripEnd
    }));
}

/**
 * 根据当前 Cesium 时钟时间，向后端请求对应航次并交由 ShipEntityMan 管理渲染
 */
async function loadTrackByCurrentClockTime() {
    const currentTimestamp = JulianDate.toDate(viewer.clock.currentTime).getTime() - 8 * 60 * 60 * 1000;
    const res = await getAisPoints(currentTimestamp);

    const records = res?.data?.records || [];
    if (!records.length) {
        throw new Error(`当前时间戳 ${currentTimestamp} 未命中任何航次`);
    }

    shipEntityMan.clear();

    let renderedCount = 0;
    records.forEach((record, idx) => {
        const mappedPoints = mapRecordToManagerPoints(record);
        if (!mappedPoints.length) {
            console.warn('跳过空内容航次记录:', { idx, shipId: record?.ship_id });
            return;
        }

        shipEntityMan.upsertPoints(mappedPoints);
        renderedCount += 1;
    });

    if (renderedCount === 0) {
        throw new Error('所有航次记录都无有效轨迹，无法渲染');
    }

    viewer.trackedEntity = null;
    return { fetchedAtMs: currentTimestamp };
}

onMounted(async () => {
    // 初始化 Cesium Viewer（按需关闭默认控件）
    viewer = new Viewer('earth', {
        imageryProvider: false,
        baseLayerPicker: false,
        sceneMode: SceneMode.SCENE2D,
        homeButton: false,
        navigationHelpButton: false,
        sceneModePicker: false,
        fullscreenButton: false,
        geocoder: false,
        infoBox: false,
        selectionIndicator: false,
        shouldAnimate: true
    });

    // 添加底图图层
    const xyz = new UrlTemplateImageryProvider({
        url: '//data.mars3d.cn/tile/img/{z}/{x}/{y}.jpg'
    });
    viewer.imageryLayers.addImageryProvider(xyz);

    // 读取后端提供的全局时间范围
    const rangeRes = await getStartEndTime();
    const startRaw = rangeRes?.data?.start_time;
    const stopRaw = rangeRes?.data?.end_time;
    const startDate = new Date(String(startRaw));
    const stopDate = new Date(String(stopRaw));
    console.log("startDate", startDate);
    console.log("stopDate", stopDate);
    // 时间格式校验
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(stopDate.getTime())) {
        throw new Error(`无效时间范围: start=${startRaw}, stop=${stopRaw}`);
    }

    const globalStart = JulianDate.fromDate(new Date(startDate.getTime() + 8 * 60 * 60 * 1000));
    const globalStop = JulianDate.fromDate(new Date(stopDate.getTime() + 8 * 60 * 60 * 1000));

    console.log("globalStart", globalStart);
    console.log("globalStop", globalStop);

    // 先绑定全局时间范围到 Cesium 时钟和时间轴
    viewer.clock.startTime = globalStart.clone();
    viewer.clock.stopTime = globalStop.clone();
    viewer.clock.currentTime = globalStart.clone();
    viewer.clock.multiplier = 60;
    viewer.clock.clockRange = ClockRange.CLAMPED;
    viewer.clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER;
    viewer.timeline.zoomTo(globalStart, globalStop);

    shipEntityMan = new ShipEntityMan(viewer, {
        iconScale: 0.35,
        defaultTrackWidth: 2
    });

    // 用当前时间点请求航次数据，并交由管理器按时间轴渲染（到达起点出现、到达终点自动回收）
    const { fetchedAtMs } = await loadTrackByCurrentClockTime();
    lastFetchSimTimeMs = fetchedAtMs;

    // 初始化镜头到固定区域，避免默认一直聚焦单船
    viewer.camera.setView({
        destination: INITIAL_VIEW_RECT
    });

    setupShipPickHandler();

    // 基于仿真时间的 onTick 触发：每跨过固定仿真时长刷新一次数据
    removeOnTickListener = viewer.clock.onTick.addEventListener(async (clock) => {
        if (isLoadingTracks) return;

        const nowMs = JulianDate.toDate(clock.currentTime).getTime();
        if (Number.isNaN(nowMs)) return;
        if (lastFetchSimTimeMs === null) {
            lastFetchSimTimeMs = nowMs;
            return;
        }

        const deltaMs = Math.abs(nowMs - lastFetchSimTimeMs);
        if (deltaMs < REFRESH_SIM_SECONDS * 1000) return;

        try {
            isLoadingTracks = true;
            const loadResult = await loadTrackByCurrentClockTime();

            lastFetchSimTimeMs = loadResult.fetchedAtMs;
        } catch (err) {
            console.error('按仿真时间刷新轨迹失败:', err);
        } finally {
            isLoadingTracks = false;
        }
    });
});

onUnmounted(() => {
    if (removeOnTickListener) {
        removeOnTickListener();
        removeOnTickListener = null;
    }

    if (clickHandler) {
        clickHandler.destroy();
        clickHandler = null;
    }

    if (shipEntityMan) {
        shipEntityMan.destroy();
        shipEntityMan = null;
    }

    // 组件卸载时销毁 Cesium 实例，避免内存泄漏
    if (viewer && !viewer.isDestroyed()) {
        viewer.destroy();
    }
});
</script>

<style scoped>
.ship-info-panel {
    pointer-events: auto;
}

.ship-info-close {
    position: absolute;
    top: 8px;
    right: 10px;
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.15);
    color: #fff;
    cursor: pointer;
    line-height: 24px;
    text-align: center;
}

.ship-info-close:hover {
    background: rgba(255, 255, 255, 0.25);
}
</style>