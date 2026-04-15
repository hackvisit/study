<template>
    <div class="ship-info">
        <div class="ship-info-item">
            <span class="ship-info-item-label">船舶名称：</span>
            <span class="ship-info-item-value">{{ ship?.vessel_name || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">船舶编号：</span>
            <span class="ship-info-item-value">{{ ship?.mmsi || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">呼号：</span>
            <span class="ship-info-item-value">{{ ship?.call_sign || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">IMO：</span>
            <span class="ship-info-item-value">{{ ship?.imo || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">船舶类型：</span>
            <span class="ship-info-item-value">{{ ship?.vessel_type || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">船宽：</span>
            <span class="ship-info-item-value">{{ ship?.width || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">船长：</span>
            <span class="ship-info-item-value">{{ ship?.length || '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">经度：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.longitude ?? '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">纬度：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.latitude ?? '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">SOG：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.sog ?? '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">COG：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.cog ?? '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">Heading：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.heading ?? '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">状态：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.status ?? '-' }}</span>
        </div>
        <div class="ship-info-item">
            <span class="ship-info-item-label">吃水：</span>
            <span class="ship-info-item-value">{{ realtimeShip?.draft ?? '-' }}</span>
        </div>
        <button @click="handleShowShipTrack">轨迹</button>
        <button @click="openPredictDialog">航线预测</button>
        <el-dialog v-model="predictDialogVisible" title="航线预测" width="720px" append-to-body destroy-on-close>
            <el-form label-width="90px">
                <el-form-item label="开始时间">
                    <el-date-picker v-model="predictStart" type="datetime" value-format="YYYY-MM-DD HH:mm:ss"
                        placeholder="请选择开始时间" style="width: 100%;" />
                </el-form-item>
                <el-form-item label="结束时间">
                    <el-date-picker v-model="predictEnd" type="datetime" value-format="YYYY-MM-DD HH:mm:ss"
                        placeholder="请选择结束时间" style="width: 100%;" />
                </el-form-item>
            </el-form>
            <template #footer>
                <el-button @click="predictDialogVisible = false">取消</el-button>
                <el-button type="primary" :loading="predictLoading" @click="handlePredictTrajectory">开始预测</el-button>
            </template>
        </el-dialog>
        <div v-if="tripList">
            <div v-for="trip in tripList" :key="trip.id || trip.source_file">
                <div class="ship-info-item">
                    <a href="#" class="ship-info-item-link" @click.prevent="handleTripFileClick(trip.source_file)">
                        {{ trip.source_file }}
                    </a>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup>
import { ref, onMounted, inject, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { getTripList, getTripFile, predictShipTrajectory, getShipInfoByTime } from '@/api/ais';

const props = defineProps({
    mmsi: {
        type: String,
        required: true
    },
    selectedTime: {
        type: String,
        default: ''
    }
});

const ship = ref(null);
const realtimeShip = ref(null);
const tripList = ref(null);
const shipEntityMan = inject('shipEntityMan', null);

const predictDialogVisible = ref(false);
const predictStart = ref('');
const predictEnd = ref('');
const predictLoading = ref(false);

const loadShipBaseInfo = async () => {
    const res = await getTripList(props.mmsi);
    ship.value = res.data;
};

const loadRealtimeShipInfo = async () => {
    if (!props.mmsi || !String(props.selectedTime || '').trim()) {
        realtimeShip.value = null;
        return;
    }

    const res = await getShipInfoByTime(props.selectedTime, props.mmsi);
    realtimeShip.value = res?.data?.point || null;
};

onMounted(async () => {
    await loadShipBaseInfo();
    await loadRealtimeShipInfo();
});

const handleShowShipTrack = async () => {
    const res = await getTripList(props.mmsi);
    tripList.value = res.data.trip_list;
};

const openPredictDialog = () => {
    predictStart.value = props.selectedTime || '';
    predictEnd.value = props.selectedTime || '';
    predictDialogVisible.value = true;
};

// 从文件名中获取 mmsi
const getMmsiFromSourceFile = (sourceFile) => {
    const normalized = String(sourceFile || '').trim();
    if (!normalized) return '';

    const firstPart = normalized.split('/')[0] || '';
    const m = firstPart.match(/\d+/);
    return m?.[0] || '';
};

const mapTripPoint = (p, fallbackMmsi) => ({
    mmsi: String(p?.mmsi || fallbackMmsi || '').trim(),
    longitude: Number(p?.longitude),
    latitude: Number(p?.latitude),
    time: p?.base_date_time
});

const handleTripFileClick = async (sourceFile) => {
    if (!sourceFile) return;

    try {
        const fileMmsi = getMmsiFromSourceFile(sourceFile);
        const res = await getTripFile(sourceFile);
        const points = res?.data
            .map((p) => mapTripPoint(p, fileMmsi))
            .filter((p) => p.mmsi && Number.isFinite(p.longitude) && Number.isFinite(p.latitude) && p.time);
        console.log("points", points);
        if (!points.length) {
            console.warn('轨迹文件无有效点位:', sourceFile, res?.data);
            return;
        }

        if (shipEntityMan?.createTrip) {
            shipEntityMan.createTrip(points);
            await shipEntityMan?.flyToTrip?.(fileMmsi || props.mmsi, {
                duration: 1.5
            });
        } else {
            console.warn('未注入 shipEntityMan，无法渲染轨迹');
        }
    } catch (error) {
        console.error('加载轨迹文件失败:', sourceFile, error);
    }
};

const handlePredictTrajectory = async () => {
    if (!predictStart.value || !predictEnd.value) {
        ElMessage.warning('请选择开始时间和结束时间');
        return;
    }

    console.log(predictStart.value, predictEnd.value);
    predictLoading.value = true;
    try {
        const res = await predictShipTrajectory(props.mmsi, String(predictStart.value), String(predictEnd.value));
        console.log("res111111111", res);
        const points = res?.data?.prediction
            .map((p) => mapTripPoint(p, props.mmsi))
            .filter((p) => p.mmsi && Number.isFinite(p.longitude) && Number.isFinite(p.latitude) && p.time);

        if (!points.length) {
            ElMessage.warning('预测结果为空，无法绘制轨迹');
            return;
        }

        if (shipEntityMan?.createTrip) {
            shipEntityMan.createTrip(points);
            await shipEntityMan?.flyToTrip?.(props.mmsi, { duration: 1.5 });
            predictDialogVisible.value = false;
            ElMessage.success('预测轨迹绘制完成');
        } else {
            ElMessage.warning('未注入 shipEntityMan，无法渲染轨迹');
        }
    } catch (error) {
        console.error('轨迹预测失败:', error);
        ElMessage.error('轨迹预测失败，请稍后重试');
    } finally {
        predictLoading.value = false;
    }
};

watch(() => props.mmsi, async () => {
    tripList.value = null;
    await loadShipBaseInfo();
    await loadRealtimeShipInfo();
});

watch(() => props.selectedTime, async () => {
    await loadRealtimeShipInfo();
});

</script>