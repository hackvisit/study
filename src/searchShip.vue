<template>
    <div id="searchShip">
        <div style="display: flex; align-items: center;">
            <el-autocomplete v-model="input" class="responsive-input" placeholder="请搜索船舶" clearable
                :fetch-suggestions="handleShipInfo" @select="handleSelectShip" />
            <el-button :icon="Search" type="primary" @click="handleSearchShip"></el-button>
        </div>
        <el-dialog v-model="shipDialogVisible" title="船舶信息" width="320px" style="position: absolute;  left: 30px; ">
            <div class="ship-info">
                <div class="ship-info-item">
                    <span class="ship-info-item-label">船舶名称：</span>
                    <span class="ship-info-item-value">{{ selectedShip?.vessel_name || '-' }}</span>
                </div>
                <div class="ship-info-item">
                    <span class="ship-info-item-label">船舶编号：</span>
                    <span class="ship-info-item-value">{{ selectedShip?.mmsi || '-' }}</span>
                </div>
                <div class="ship-info-item">
                    <span class="ship-info-item-label">呼号：</span>
                    <span class="ship-info-item-value">{{ selectedShip?.call_sign || '-' }}</span>
                </div>
                <div class="ship-info-item">
                    <span class="ship-info-item-label">船舶类型：</span>
                    <span class="ship-info-item-value">{{ selectedShip?.vessel_type || '-' }}</span>
                </div>
            </div>
        </el-dialog>
    </div>

</template>

<script setup>
import { ref } from 'vue';
import { Search, CircleClose } from '@element-plus/icons-vue';
import { searchShipInfo } from '@/api/ais';

const input = ref('');
const shipDialogVisible = ref(false);
const selectedShip = ref(null);

const handleSelectShip = (item) => {
    selectedShip.value = item;
    shipDialogVisible.value = true;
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