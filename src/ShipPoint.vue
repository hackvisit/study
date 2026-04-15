<template>
    <div id="earth" :style="{
        'margin': '0 auto',
        'width': '100%',
        'height': windowHeight
    }
        "></div>
    <div style="position: absolute; top: 20px; left: 30px; ">
        <SearchShip :get-current-time="getCurrentClockTimeString" />
    </div>
    <el-dialog style="position: absolute;  left: 30px; " v-model="shipInfoDialogVisible" title="船舶信息" width="360px"
        append-to-body @closed="handleCloseShipInfo">
        <ShipInfo v-if="selectedMmsi" :mmsi="selectedMmsi" :selected-time="selectedClockTime" />
    </el-dialog>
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
const REFRESH_SIM_SECONDS = 25 * 60 * 365;//每25分钟刷新一次
let shipEntityMan = null;
const selectedMmsi = ref('');
const selectedClockTime = ref('');
const shipInfoDialogVisible = ref(false);
provide('shipEntityMan', {
    createTrip: (...args) => shipEntityMan?.createTrip?.(...args),
    flyToTrip: (...args) => shipEntityMan?.flyToTrip?.(...args)
});
const handleCloseShipInfo = () => {
    selectedMmsi.value = '';
    selectedClockTime.value = '';
};

const getCurrentClockTimeString = () => {
    if (!viewer || !viewer.clock?.currentTime) return '';
    return JulianDate.toDate(viewer.clock.currentTime).toISOString().slice(0, 19).replace('T', ' ');
};

// 相机高度低于该值时，切换为“长三角形”船舶符号
const SHIP_DETAIL_HEIGHT = 100000;

// 初始视角：美国区域（含美国本土大范围）
const INITIAL_VIEW_RECT = Rectangle.fromDegrees(-130, 22, -65, 52);

function formatBeijingDateParts(julianDate) {
    const utcDate = JulianDate.toDate(julianDate);
    const beijingDate = new Date(utcDate.getTime() + 8 * 60 * 60 * 1000);

    const yyyy = beijingDate.getUTCFullYear();
    const mm = String(beijingDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(beijingDate.getUTCDate()).padStart(2, '0');
    const hh = String(beijingDate.getUTCHours()).padStart(2, '0');
    const min = String(beijingDate.getUTCMinutes()).padStart(2, '0');
    const ss = String(beijingDate.getUTCSeconds()).padStart(2, '0');

    return { yyyy, mm, dd, hh, min, ss };
}

function applyBeijingTimeAxis(viewerInstance) {
    if (!viewerInstance) return;

    if (viewerInstance.animation?.viewModel) {
        viewerInstance.animation.viewModel.dateFormatter = (date) => {
            const { yyyy, mm, dd } = formatBeijingDateParts(date);
            return `${yyyy}-${mm}-${dd}`;
        };

        viewerInstance.animation.viewModel.timeFormatter = (date) => {
            const { hh, min, ss } = formatBeijingDateParts(date);
            return `${hh}:${min}:${ss}`;
        };
    }

    if (viewerInstance.timeline) {
        viewerInstance.timeline.makeLabel = (time) => {
            const { yyyy, mm, dd, hh, min, ss } = formatBeijingDateParts(time);
            return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
        };
    }
}

function setupShipPickHandler() {
    //创建Cesium鼠标事件处理器
    clickHandler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    clickHandler.setInputAction((movement) => {
        const picked = viewer.scene.pick(movement.position);
        if (!defined(picked) || !picked.id) return;

        const pickedEntity = picked.id;
        const currentTime = viewer.clock.currentTime;
        console.log("currentTime", currentTime);
        const currentHeight = viewer.camera.positionCartographic.height;

        // 只在“三角形 billboard 可见”时允许点击，避免点符号阶段误触
        const ddc = pickedEntity?.billboard?.distanceDisplayCondition?.getValue?.(currentTime);
        console.log("ddc", ddc);
        if (ddc) {
            const inRange = currentHeight >= ddc.near && currentHeight <= ddc.far;
            if (!inRange) return;
        } else if (currentHeight > SHIP_DETAIL_HEIGHT) {
            // 兜底：若没有 distanceDisplayCondition，沿用阈值判断
            console.log('height/range', currentHeight, ddc?.near, ddc?.far);
            return;
        }

        const mmsi = pickedEntity?.properties?.mmsi?.getValue?.(currentTime);
        console.log("pickedEntity", pickedEntity);
        if (!mmsi) return;

        const mmsiStr = String(mmsi);
        const pickedTimeStr = JulianDate.toDate(currentTime).toISOString().slice(0, 19).replace('T', ' ');
        console.log("pickedTimeStr", pickedTimeStr);
        selectedClockTime.value = pickedTimeStr;
        if (selectedMmsi.value === mmsiStr) {
            shipInfoDialogVisible.value = true;
            return;
        }
        selectedMmsi.value = mmsiStr;
        shipInfoDialogVisible.value = true;
    }, ScreenSpaceEventType.LEFT_CLICK);
}
//将航次记录转换为管理器点
function mapRecordToManagerPoints(record) {
    const mmsi = String(record?.ship_id || '').trim();
    if (!mmsi) return [];
    //获取航次开始时间
    const tripStart = record?.trip_start_time;
    //获取航次结束时间
    const tripEnd = record?.trip_end_time;
    //获取航次点
    const points = Array.isArray(record?.points) ? record.points : [];

    //将航次点转换为管理器点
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
    //获取航次记录
    const records = res?.data?.records || [];
    if (!records.length) {
        throw new Error(`当前时间戳 ${currentTimestamp} 未命中任何航次`);
    }
    //清空所有船舶实体
    shipEntityMan.clear();

    let renderedCount = 0;
    //遍历航次记录，将每个航次记录转换为管理器点，并添加到管理器中
    records.forEach((record, idx) => {
        const mappedPoints = mapRecordToManagerPoints(record);
        if (!mappedPoints.length) {
            console.warn('跳过空内容航次记录:', { idx, shipId: record?.ship_id });
            return;
        }

        //将每个航次记录转换为管理器点，并添加到管理器中
        shipEntityMan.upsertPoints(mappedPoints);
        renderedCount += 1;
    });

    if (renderedCount === 0) {
        throw new Error('所有航次记录都无有效轨迹，无法渲染');
    }

    //清空跟踪实体
    viewer.trackedEntity = null;
    //返回当前时间戳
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

    // 将动画面板与时间轴标签格式化为北京时间（UTC+8）
    applyBeijingTimeAxis(viewer);

    // 添加底图图层
    const xyz = new UrlTemplateImageryProvider({
        url: '//data.mars3d.cn/tile/img/{z}/{x}/{y}.jpg'
    });
    viewer.imageryLayers.addImageryProvider(xyz);

    // 读取后端提供的全局时间范围
    const rangeRes = await getStartEndTime();
    const startRaw = rangeRes?.data?.start_time;
    const stopRaw = rangeRes?.data?.end_time;
    //将时间转换为日期对象
    const startDate = new Date(String(startRaw));
    const stopDate = new Date(String(stopRaw));
    // 时间格式校验
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(stopDate.getTime())) {
        throw new Error(`无效时间范围: start=${startRaw}, stop=${stopRaw}`);
    }
    //将时间转换为JulianDate对象，Cesium时间比北京时间玩8小时
    const globalStart = JulianDate.fromDate(new Date(startDate.getTime() + 8 * 60 * 60 * 1000));
    const globalStop = JulianDate.fromDate(new Date(stopDate.getTime() + 8 * 60 * 60 * 1000));

    // 先绑定全局时间范围到 Cesium 时钟和时间轴
    viewer.clock.startTime = globalStart.clone();//克隆一个新对象，避免修改原始对象
    viewer.clock.stopTime = globalStop.clone();
    viewer.clock.currentTime = globalStart.clone();
    viewer.clock.multiplier = 60;//时间流速倍率
    viewer.clock.clockRange = ClockRange.CLAMPED;//到终点后不循环，停在边界。
    viewer.clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER;//按系统时间推进，再乘上 multiplier。
    viewer.timeline.zoomTo(globalStart, globalStop);//缩放时间轴到全局时间范围

    shipEntityMan = new ShipEntityMan(viewer, {
        iconScale: 0.2,
        defaultTrackWidth: 2
    });

    // 用当前时间点请求航次数据，并交由管理器按时间轴渲染（到达起点出现、到达终点自动回收）
    const { fetchedAtMs } = await loadTrackByCurrentClockTime();
    lastFetchSimTimeMs = fetchedAtMs;//记录最后请求时间戳

    // 初始化镜头到固定区域，避免默认一直聚焦单船
    viewer.camera.setView({
        destination: INITIAL_VIEW_RECT
    });

    setupShipPickHandler();//设置船舶拾取处理器

    // 基于仿真时间的 onTick 触发：每跨过固定仿真时长刷新一次数据
    removeOnTickListener = viewer.clock.onTick.addEventListener(async (clock) => {
        if (isLoadingTracks) return;//如果正在加载航次，直接返回

        const nowMs = JulianDate.toDate(clock.currentTime).getTime();
        if (Number.isNaN(nowMs)) return;
        //如果最后请求时间戳为空，记录当前时间戳
        if (lastFetchSimTimeMs === null) {
            lastFetchSimTimeMs = nowMs;
            return;
        }

        const deltaMs = Math.abs(nowMs - lastFetchSimTimeMs);
        if (deltaMs < REFRESH_SIM_SECONDS * 1000) return;//如果时间差小于25分钟，直接返回

        try {
            isLoadingTracks = true;//设置正在加载航次
            const loadResult = await loadTrackByCurrentClockTime();//加载航次

            lastFetchSimTimeMs = loadResult.fetchedAtMs;//记录最后请求时间戳
        } catch (err) {
            console.error('按仿真时间刷新轨迹失败:', err);
        } finally {
            isLoadingTracks = false;//设置正在加载航次为false
        }
    });
});

onUnmounted(() => {
    if (removeOnTickListener) {
        removeOnTickListener();//移除时间轴监听器
        removeOnTickListener = null;
    }

    if (clickHandler) {
        clickHandler.destroy();
        clickHandler = null;//销毁鼠标事件处理器
    }

    if (shipEntityMan) {
        shipEntityMan.destroy();//销毁船舶实体管理器
        shipEntityMan = null;
    }

    // 组件卸载时销毁 Cesium 实例，避免内存泄漏
    if (viewer && !viewer.isDestroyed()) {
        viewer.destroy();//销毁Cesium实例
    }
});
</script>

<style scoped></style>