import {
    Cartesian2,
    Cartesian3,
    CallbackProperty,
    Color,
    JulianDate,
    Math as CesiumMath,
    SampledPositionProperty,
    TimeInterval,
    DistanceDisplayCondition,
    VerticalOrigin,
    TimeIntervalCollection
} from 'cesium';

// 相机高度低于该值时，切换为“长三角形”船舶符号
const SHIP_DETAIL_HEIGHT = 100000;
// 简单的长三角形 SVG（朝上），用于近景显示
const SHIP_TRIANGLE_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 128">
  <polygon points="32,4 56,124 32,108 8,124" fill="#ffd400" stroke="#111" stroke-width="4"/>
</svg>
`)}`;

/**
 * 船舶实体管理器
 * - 以 mmsi 作为唯一编号管理实体
 * - 支持逐点/批量更新 AIS 点
 * - 支持按当前时间动态绘制指定船舶航迹
 */
export default class ShipEntityMan {
    constructor(viewer, options = {}) {
        if (!viewer) {
            throw new Error('ShipEntityMan: viewer 不能为空');
        }

        this.viewer = viewer;
        this.options = {
            iconScale: 0.35,
            iconFillStyle: '#00ffff',
            iconStrokeStyle: '#ffffff',
            iconStrokeWidth: 2,
            defaultTrackWidth: 2,
            colorAlpha: 0.75,
            ...options
        };

        // mmsi -> ShipRecord
        this.shipMap = new Map();
        // mmsi -> Color
        this.colorMap = new Map();

        this.focusTrackMmsi = null;
    }

    /**
     * 批量上报 AIS 点
     * point 结构示例：
     * {
     *   mmsi: '205097000',
     *   longitude: 121.5,
     *   latitude: 31.2,
     *   cog: 90,
     *   time: 1713000000000 // 或 Date/ISO 字符串
     * }
     */
    upsertPoints(points = []) {
        if (!Array.isArray(points) || points.length === 0) {
            return;
        }

        // 先按 mmsi 分组，再按时间升序，保证采样添加顺序正确
        const grouped = new Map();
        points.forEach((p) => {
            if (!p?.mmsi) {
                return;
            }
            if (!grouped.has(p.mmsi)) {
                grouped.set(p.mmsi, []);
            }
            grouped.get(p.mmsi).push(p);
        });

        grouped.forEach((rows, mmsi) => {
            rows.sort((a, b) => this._toTimeMs(a.time) - this._toTimeMs(b.time));
            rows.forEach((row) => this.upsertPoint(mmsi, row));
            this._refreshAvailability(mmsi);
        });
    }

    /**
     * 上报单个 AIS 点
     */
    upsertPoint(mmsi, point) {
        const parsed = this._parsePoint(mmsi, point);
        if (!parsed) {
            return false;
        }

        const ship = this._ensureShip(parsed.mmsi);

        // 去重：同一毫秒时间戳只保留一次
        if (ship.usedTimeMs.has(parsed.timeMs)) {
            return false;
        }

        ship.usedTimeMs.add(parsed.timeMs);
        ship.sampledPosition.addSample(parsed.time, parsed.position);
        ship.trackTimes.push(parsed.time.clone());
        ship.trackPositions.push(parsed.position);
        ship.trackCogs.push(parsed.cog);

        return true;
    }

    /**
     * 设置需要显示动态航迹的船（仅一条）
     */
    setFocusTrack(mmsi) {
        this.focusTrackMmsi = mmsi || null;
        this.shipMap.forEach((ship, key) => {
            const shouldShow = !!this.focusTrackMmsi && key === this.focusTrackMmsi;
            if (shouldShow) {
                if (!ship.entity.polyline) {
                    ship.entity.polyline = {
                        positions: ship.dynamicTrackPositions,
                        width: this.options.defaultTrackWidth,
                        material: ship.color
                    };
                }
            } else if (ship.entity.polyline) {
                ship.entity.polyline = undefined;
            }
        });
    }

    /**
     * 删除某条船
     */
    removeShip(mmsi) {
        const ship = this.shipMap.get(mmsi);
        if (!ship) {
            return false;
        }

        this.viewer.entities.remove(ship.entity);
        this.shipMap.delete(mmsi);
        return true;
    }

    /**
     * 清空全部船舶
     */
    clear() {
        this.shipMap.forEach((ship) => {
            this.viewer.entities.remove(ship.entity);
        });
        this.shipMap.clear();
    }

    hasShip(mmsi) {
        return this.shipMap.has(mmsi);
    }

    getEntity(mmsi) {
        return this.shipMap.get(mmsi)?.entity;
    }

    getAllEntities() {
        return [...this.shipMap.values()].map((s) => s.entity);
    }

    /**
     * 让视角飞到全部船舶
     */
    flyToAll(options = { duration: 1.5 }) {
        const list = this.getAllEntities();
        if (list.length === 0) {
            return Promise.resolve();
        }
        return this.viewer.flyTo(list, options);
    }

    _ensureShip(mmsi) {
        if (this.shipMap.has(mmsi)) {
            return this.shipMap.get(mmsi);
        }

        const color = this._getTrackColor(mmsi);
        const sampledPosition = new SampledPositionProperty();

        const ship = {
            mmsi,
            color,
            sampledPosition,
            usedTimeMs: new Set(),
            trackTimes: [],
            trackPositions: [],
            trackCogs: [],
            dynamicTrackPositions: null,
            dynamicRotation: null,
            entity: null
        };

        ship.dynamicTrackPositions = new CallbackProperty(() => {
            const now = this.viewer.clock.currentTime;
            let right = -1;
            for (let i = 0; i < ship.trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(ship.trackTimes[i], now)) {
                    right = i;
                } else {
                    break;
                }
            }
            if (right < 1) {
                return [];
            }
            return ship.trackPositions.slice(0, right + 1);
        }, false);

        ship.dynamicRotation = new CallbackProperty(() => {
            const now = this.viewer.clock.currentTime;
            let idx = -1;
            for (let i = 0; i < ship.trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(ship.trackTimes[i], now)) {
                    idx = i;
                } else {
                    break;
                }
            }
            if (idx < 0) {
                return 0;
            }
            return CesiumMath.toRadians(ship.trackCogs[idx] || 0);
        }, false);

        ship.dynamicRotation = new CallbackProperty(() => {
            const now = this.viewer.clock.currentTime;
            let idx = -1;
            for (let i = 0; i < ship.trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(ship.trackTimes[i], now)) {
                    idx = i;
                } else {
                    break;
                }
            }
            if (idx < 0) {
                return 0;
            }
            return CesiumMath.toRadians(ship.trackCogs[idx] || 0);
        }, false);

        ship.dynamicRotation = new CallbackProperty(() => {
            const now = this.viewer.clock.currentTime;
            let idx = -1;
            for (let i = 0; i < ship.trackTimes.length; i += 1) {
                if (JulianDate.lessThanOrEquals(ship.trackTimes[i], now)) {
                    idx = i;
                } else {
                    break;
                }
            }
            if (idx < 0) {
                return 0;
            }
            return CesiumMath.toRadians(ship.trackCogs[idx] || 0);
        }, false);

        ship.entity = this.viewer.entities.add({
            id: `ship-${mmsi}`,
            name: `MMSI ${mmsi}`,
            position: sampledPosition,
            // 远景：点符号
            point: {
                pixelSize: 10,
                color: Color.YELLOW,
                distanceDisplayCondition: new DistanceDisplayCondition(SHIP_DETAIL_HEIGHT, Number.MAX_VALUE)
            },
            // 近景：长三角形船舶图标（跟随 orientation 旋转）
            billboard: {
                image: SHIP_TRIANGLE_SVG,
                scale: this.options.iconScale,
                rotation: ship.dynamicRotation,
                alignedAxis: Cartesian3.UNIT_Z,
                color,
                verticalOrigin: VerticalOrigin.CENTER,
                distanceDisplayCondition: new DistanceDisplayCondition(0, SHIP_DETAIL_HEIGHT),
                pixelOffset: new Cartesian2(0, 0)
            }
        });

        this.shipMap.set(mmsi, ship);

        if (this.focusTrackMmsi && this.focusTrackMmsi === mmsi) {
            this.setFocusTrack(this.focusTrackMmsi);
        }

        return ship;
    }

    _refreshAvailability(mmsi) {
        const ship = this.shipMap.get(mmsi);
        if (!ship || ship.trackTimes.length < 2) {
            return;
        }

        const first = ship.trackTimes[0];
        const last = ship.trackTimes[ship.trackTimes.length - 1];
        if (!first || !last || JulianDate.greaterThan(first, last)) {
            return;
        }

        ship.entity.availability = new TimeIntervalCollection([
            new TimeInterval({
                start: first,
                stop: last
            })
        ]);
    }

    _parsePoint(mmsi, point) {
        const shipMmsi = String(mmsi || point?.mmsi || '').trim();
        if (!shipMmsi) {
            return null;
        }

        const longitude = Number(point?.longitude);
        const latitude = Number(point?.latitude);
        const cog = Number.isFinite(Number(point?.cog)) ? Number(point?.cog) : 0;

        const coordValid = Number.isFinite(longitude)
            && Number.isFinite(latitude)
            && longitude >= -180
            && longitude <= 180
            && latitude >= -90
            && latitude <= 90;
        if (!coordValid) {
            return null;
        }

        const timeMs = this._toTimeMs(point?.time);
        if (!Number.isFinite(timeMs)) {
            return null;
        }

        const date = new Date(timeMs);
        const time = JulianDate.fromDate(date);
        const position = Cartesian3.fromDegrees(longitude, latitude, 0);
        if (![position.x, position.y, position.z].every(Number.isFinite)) {
            return null;
        }

        return {
            mmsi: shipMmsi,
            longitude,
            latitude,
            cog,
            timeMs,
            time,
            position
        };
    }

    _toTimeMs(value) {
        if (typeof value === 'number') {
            return value;
        }
        if (value instanceof Date) {
            return value.getTime();
        }
        if (typeof value === 'string') {
            // 兼容 "YYYY-MM-DD HH:mm:ss"
            const normalized = value.includes('T') ? value : value.replace(' ', 'T');
            const d = new Date(normalized.endsWith('Z') ? normalized : `${normalized}Z`);
            return d.getTime();
        }
        return Number.NaN;
    }

    _getTrackColor(mmsi) {
        if (!this.colorMap.has(mmsi)) {
            this.colorMap.set(mmsi, Color.fromRandom({ alpha: this.options.colorAlpha }));
        }
        return this.colorMap.get(mmsi);
    }
}
