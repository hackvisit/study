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
</template>

<script setup>
import { onMounted, ref } from 'vue';
import {
    Ion,
    Viewer,
    UrlTemplateImageryProvider,
    Cartesian3,
    HeadingPitchRoll,
    Transforms,
    Math as CesiumMath,
    Color,
    SceneMode,
    JulianDate,
    ClockRange,
    ClockStep,
    TimeInterval,
    TimeIntervalCollection,
    SampledPositionProperty,
    CallbackProperty,
    Cartesian2
} from 'cesium';
import "cesium/Build/Cesium/Widgets/widgets.css";
import SearchShip from './searchShip.vue';
import { getStartEndTime } from '@/api/ais';
Ion.defaultAccessToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiJkYzgxZTMxMy0zZGY1LTRiMmMtYjVlZC1lNTYwNmE1YjQxMDQiLCJpZCI6MTgwMzg4LCJpYXQiOjE3Mzc0NTEzNTl9.aSha003T-JUXZEXChQSAV-ZzKDoF5Be-J52qLqH3XYI';
window.CESIUM_BASE_URL = '/cesium/';

const windowHeight = ref(window.innerHeight + 'px');

onMounted(async () => {
    // 1) 创建 Cesium Viewer，并添加底图
    const viewer = new Viewer('earth', {
        imageryProvider: false,
        baseLayerPicker: false,
        sceneMode: SceneMode.SCENE2D,
        homeButton: false,
        navigationHelpButton: false,
        sceneModePicker: false,
        fullscreenButton: false,
        geocoder: false,
        infoBox: false,
        selectionIndicator: false
    });

    const xyz = new UrlTemplateImageryProvider({
        url: '//data.mars3d.cn/tile/img/{z}/{x}/{y}.jpg'
    });
    viewer.imageryLayers.addImageryProvider(xyz);

    // 2) 读取清单，获取所有 CSV 文件名
    const manifestRes = await fetch('/Data/manifest.json');
    const fileNames = await manifestRes.json();

    // 3) 把所有 CSV 数据点加载到内存，并统一按时间排序
    const points = [];

    await Promise.all(
        fileNames.filter((_, i) => i < 100).map(async (fileName) => {
            const res = await fetch(`/Data/${fileName}`);
            const text = await res.text();
            const lines = text.trim().split(/\r?\n/);
            if (lines.length <= 1) {
                return;
            }

            // 解析表头，获取字段位置
            const headers = lines[0].split(',');
            const idx = {
                mmsi: headers.indexOf('mmsi'),
                longitude: headers.indexOf('longitude'),
                latitude: headers.indexOf('latitude'),
                cog: headers.indexOf('cog'),
                base_date_time: headers.indexOf('base_date_time')
            };

            // 逐行解析 AIS 记录
            for (let i = 1; i < lines.length; i += 1) {
                const cols = lines[i].split(',');
                const mmsi = cols[idx.mmsi]?.trim();
                const longitude = Number(cols[idx.longitude]);
                const latitude = Number(cols[idx.latitude]);
                const cog = Number(cols[idx.cog] || 0);
                const baseDateTime = cols[idx.base_date_time];

                const isCoordValid = Number.isFinite(longitude)
                    && Number.isFinite(latitude)
                    && longitude >= -180
                    && longitude <= 180
                    && latitude >= -90
                    && latitude <= 90;
                if (!mmsi || !isCoordValid) {
                    continue;
                }

                // 将时间字符串转为时间戳（毫秒）
                const time = new Date(baseDateTime.replace(' ', 'T') + 'Z').getTime();
                if (Number.isNaN(time)) {
                    continue;
                }

                points.push({
                    mmsi,
                    longitude,
                    latitude,
                    cog,
                    time
                });
            }
        })
    )

    // 按时间升序排序 （待优化）
    points.sort((a, b) => a.time - b.time);

    if (points.length === 0) {
        return;
    }

    // 按船舶分组，构建时间采样点
    const shipSamples = new Map();
    points.forEach((row) => {
        if (!shipSamples.has(row.mmsi)) {
            shipSamples.set(row.mmsi, []);
        }
        shipSamples.get(row.mmsi).push(row);
    });

    const rangeRes = await getStartEndTime();
    const startRaw = rangeRes?.data?.start_time;
    const stopRaw = rangeRes?.data?.end_time;
    const startDate = new Date(String(startRaw));
    const stopDate = new Date(String(stopRaw));

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(stopDate.getTime())) {
        throw new Error(`无效时间范围: start=${startRaw}, stop=${stopRaw}`);
    }

    const start = JulianDate.fromDate(startDate);
    const stop = JulianDate.fromDate(stopDate);

    // 绑定 Cesium 时间轴
    viewer.clock.startTime = start.clone();
    viewer.clock.stopTime = stop.clone();
    viewer.clock.currentTime = start.clone();
    // 时间流速倍率
    viewer.clock.multiplier = 60;
    // 到终点后不循环，停在边界。
    viewer.clock.clockRange = ClockRange.CLAMPED;
    // 按系统时间推进，再乘上 multiplier。
    viewer.clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER;
    viewer.timeline.zoomTo(start, stop);

    const trackColorMap = new Map();
    const getTrackColor = (mmsi) => {
        if (!trackColorMap.has(mmsi)) {
            trackColorMap.set(mmsi, Color.fromRandom({ alpah: 0.75 }));
        }
        return trackColorMap.get(mmsi);
    };
    const focusTrackMmsi = '205097000';

    const shipEntities = [];
    const invalidSummary = [];

    const triangleCanvas = document.createElement('canvas');
    triangleCanvas.width = 32;
    triangleCanvas.height = 32;
    const triangleCtx = triangleCanvas.getContext('2d');
    if (triangleCtx) {
        triangleCtx.fillStyle = '#00ffff';
        triangleCtx.strokeStyle = '#ffffff';
        triangleCtx.lineWidth = 2;
        triangleCtx.beginPath();
        triangleCtx.moveTo(16, 4);
        triangleCtx.lineTo(28, 28);
        triangleCtx.lineTo(4, 28);
        triangleCtx.closePath();
        triangleCtx.fill();
        triangleCtx.stroke();
    }

    shipSamples.forEach((rows, mmsi) => {
        if (rows.length < 2) {
            return;
        }

        /* 按时间采样的位置属性
        你后面会不断 addSample(time, position) 往里面塞时间点和坐标；
        Cesium 会根据当前 viewer.clock.currentTime，自动取出该时刻的位置；
        如果当前时刻不在采样点上，会在前后采样点之间做插值，让运动连续平滑。
        */
        const sampledPosition = new SampledPositionProperty();
        let validCount = 0;
        let invalidCount = 0;
        let firstValidTime;
        let lastValidTime;
        const trackPositions = [];
        const trackTimes = [];
        const trackCogs = [];
        const usedTime = new Set();

        rows.forEach((row) => {
            const sampleDate = new Date(row.time);
            const sampleTime = JulianDate.fromDate(sampleDate);
            const timeKey = sampleDate.getTime();
            const samplePosition = Cartesian3.fromDegrees(row.longitude, row.latitude, 0);
            const isCartesianValid = Number.isFinite(samplePosition.x)
                && Number.isFinite(samplePosition.y)
                && Number.isFinite(samplePosition.z);

            if (!isCartesianValid || Number.isNaN(timeKey) || usedTime.has(timeKey)) {
                invalidCount += 1;
                return;
            }

            usedTime.add(timeKey);
            sampledPosition.addSample(sampleTime, samplePosition);
            trackPositions.push(samplePosition);
            trackTimes.push(sampleTime.clone());
            trackCogs.push(Number.isFinite(row.cog) ? row.cog : 0);
            validCount += 1;

            if (!firstValidTime) {
                firstValidTime = sampleTime.clone();
            }
            lastValidTime = sampleTime.clone();
        });

        if (invalidCount > 0) {
            invalidSummary.push({ mmsi, invalidCount, total: rows.length });
        }

        if (validCount < 2 || !firstValidTime || !lastValidTime || JulianDate.greaterThan(firstValidTime, lastValidTime)) {
            return;
        }

        const color = getTrackColor(mmsi);

        const dynamicTrackPositions = new CallbackProperty(() => {
            const now = viewer.clock.currentTime;
            let right = -1;
            for (let i = 0; i < trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(trackTimes[i], now)) {
                    right = i;
                } else {
                    break;
                }
            }
            if (right < 1) {
                return [];
            }
            return trackPositions.slice(0, right + 1);
        }, false);

        const dynamicRotation = new CallbackProperty(() => {
            const now = viewer.clock.currentTime;
            let idx = -1;
            for (let i = 0; i < trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(trackTimes[i], now)) {
                    idx = i;
                } else {
                    break;
                }
            }
            if (idx < 0) {
                return 0;
            }
            return CesiumMath.toRadians(trackCogs[idx] || 0);
        }, false);

        const entityOptions = {
            name: `MMSI ${mmsi}`,
            position: sampledPosition,
            billboard: {
                image: triangleCanvas,
                scale: 0.5,
                rotation: dynamicRotation,
                alignedAxis: Cartesian3.UNIT_Z,
                color,
                pixelOffset: new Cartesian2(0, 0)
            },
            availability: new TimeIntervalCollection([
                new TimeInterval({
                    start: firstValidTime,
                    stop: lastValidTime
                })
            ])
        };

        if (mmsi === focusTrackMmsi) {
            entityOptions.polyline = {
                positions: dynamicTrackPositions,
                width: 2,
                material: color
            };
        }

        const entity = viewer.entities.add(entityOptions);

        shipEntities.push(entity);
    });

    if (invalidSummary.length > 0) {
        console.warn('Detected invalid AIS points (skipped):', invalidSummary.slice(0, 20));
    }

    viewer.clock.shouldAnimate = true;

    if (shipEntities.length > 0) {
        viewer.flyTo(shipEntities, { duration: 1.5 });
    }
});
</script>