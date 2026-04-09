<template>
    <div id="searchShip">
        <el-autocomplete v-model="input" class="responsive-input" placeholder="请搜索船舶" :suffix-icon="Search"
            :fetch-suggestions="handleShipInfo" />
    </div>

</template>

<script setup>
import { ref } from 'vue';
const input = ref('');
import { searchShipInfo } from '@/api/ais';
const handleShipInfo = async (query, cb) => {
    if (!query) {
        cb([]);
        return;
    }
    const res = await searchShipInfo(query);
    console.log("1111111111111111", res.data.records);
    if (res.data.records) {
        cb(res.data.records.map(item => ({
            value: item.vessel_name + '(mmsi:' + item.mmsi + ')',
            ...item
        })));
    } else {
        cb([]);
    }
}
</script>

<style scoped>
#searchShip {
    width: 100%;
}
</style>