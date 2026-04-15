<template>
    <div id="searchShip">
        <div style="display: flex; align-items: center;">
            <el-autocomplete v-model="input" class="responsive-input" placeholder="请搜索船舶" clearable
                :fetch-suggestions="handleShipInfo" @select="handleSelectShip" />
            <el-button :icon="Search" type="primary" @click="handleShipInfo"></el-button>
        </div>
        <el-dialog v-model="shipDialogVisible" title="船舶信息" width="320px" style="position: absolute;  left: 30px; ">
            <ShipInfo v-if="selectedMmsi" :mmsi="selectedMmsi" :selected-time="selectedTime" />
        </el-dialog>
    </div>

</template>

<script setup>
import { ref } from 'vue';
import { Search } from '@element-plus/icons-vue';
import { searchShipInfo } from '@/api/ais';
import ShipInfo from '@/ShipInfo.vue';

const props = defineProps({
    getCurrentTime: {
        type: Function,
        default: null
    }
});

const input = ref('');
const shipDialogVisible = ref(false);
const selectedMmsi = ref('');
const selectedTime = ref('');
const handleSelectShip = (item) => {
    selectedMmsi.value = String(item?.mmsi || '');
    shipDialogVisible.value = !!selectedMmsi.value;

    const currentClockTime = typeof props.getCurrentTime === 'function'
        ? String(props.getCurrentTime() || '')
        : '';
    selectedTime.value = currentClockTime || String(item?.base_date_time || '');
};

const handleShipInfo = async (query, cb) => {
    if (!query) {
        cb([]);
        return;
    }

    try {
        const res = await searchShipInfo(query);
        console.log("res", res);
        if (res?.data) {
            cb(res.data.map(item => ({
                value: `${item.vessel_name || '未知船舶'} (mmsi:${item.mmsi || '-'})`,
                ...item
            })));
        } else {
            cb([]);
        }
    } catch (error) {
        console.error('搜索船舶失败:', error);
        cb([]);
    }
};

</script>

<style scoped>
#searchShip {
    width: 100%;
}
</style>