import pandas as pd
import json
import glob

# ---------- 1. 读取 data 文件夹下所有 part 文件 ----------
csv_files = glob.glob("data/2026*-citibike-tripdata-part*.csv")
if not csv_files:
    raise FileNotFoundError("data/ 文件夹里没有找到 part 文件，请检查文件名和路径")

frames = []
for f in csv_files:
    print(f"正在读取: {f}")
    df = pd.read_csv(
        f,
        nrows=500000,  # 每个文件只读 50 万行，4 个文件约 200 万行，足够呈现潮汐规律
        usecols=[
            "started_at", "ended_at",
            "start_station_id", "start_station_name",
            "start_lat", "start_lng",
            "end_station_id", "end_station_name",
            "end_lat", "end_lng",
        ],
        parse_dates=["started_at", "ended_at"],
    )
    frames.append(df)

df = pd.concat(frames, ignore_index=True)
print(f"总行程数: {len(df):,}")

# ---------- 2. 清洗 ----------
df = df.dropna(subset=["start_station_id", "end_station_id", "start_lat", "start_lng"])
df = df[(df.start_lat.between(40, 41)) & (df.start_lng.between(-75, -73))]

# ---------- 3. 按半小时窗口聚合流出与流入 ----------
df["time_slot"] = df["started_at"].dt.floor("30min")

outflow = (
    df.groupby(["start_station_id", "time_slot"])
    .agg(outflow=("start_station_id", "size"),
         station_name=("start_station_name", "first"),
         lat=("start_lat", "first"),
         lon=("start_lng", "first"))
    .reset_index()
    .rename(columns={"start_station_id": "station_id"})
)

inflow = (
    df.groupby(["end_station_id", "time_slot"])
    .agg(inflow=("end_station_id", "size"))
    .reset_index()
    .rename(columns={"end_station_id": "station_id"})
)

flow = pd.merge(outflow, inflow, on=["station_id", "time_slot"], how="outer").fillna(0)
flow["net"] = flow["inflow"] - flow["outflow"]
flow["total"] = flow["inflow"] + flow["outflow"]

flow = flow.sort_values(["station_id", "time_slot"])
flow["station_name"] = flow.groupby("station_id")["station_name"].transform(lambda s: s.ffill().bfill())
flow["lat"] = flow.groupby("station_id")["lat"].transform(lambda s: s.ffill().bfill())
flow["lon"] = flow.groupby("station_id")["lon"].transform(lambda s: s.ffill().bfill())
flow = flow.dropna(subset=["lat", "lon"])

# ---------- 4. 导出 JSON（自动挑选数据最丰富的一天作为演示日）----------
stations = (
    flow[["station_id", "station_name", "lat", "lon"]]
    .drop_duplicates("station_id")
    .rename(columns={"station_id": "id", "station_name": "name"})
    .to_dict("records")
)

flow["date_str"] = flow["time_slot"].dt.strftime("%Y-%m-%d")
demo_date = flow.groupby("date_str")["total"].sum().idxmax()
print(f"自动选取演示日期: {demo_date}")

demo_flow = flow[flow["date_str"] == demo_date].copy()
demo_flow["slot_str"] = demo_flow["time_slot"].dt.strftime("%H:%M")
slots = sorted(demo_flow["slot_str"].unique().tolist())

flows_by_slot = {}
for slot_str, group in demo_flow.groupby("slot_str"):
    flows_by_slot[slot_str] = (
        group[["station_id", "net", "total"]]
        .rename(columns={"station_id": "id", "net": "n", "total": "t"})
        .to_dict("records")
    )

out = {"stations": stations, "slots": slots, "flows": flows_by_slot}
with open("netflow.json", "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False)

print(f"导出完成！演示日期: {demo_date}，共 {len(slots)} 个时间片。")