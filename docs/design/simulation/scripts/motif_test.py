import csv, json, statistics as st
from scipy import stats
rows=list(csv.DictReader(open("data/peptide_binding.tsv"),delimiter="\t"))
a=[float(r["binding_score"]) for r in rows if r["has_motif"]=="1"]
b=[float(r["binding_score"]) for r in rows if r["has_motif"]=="0"]
t=stats.ttest_ind(a,b,equal_var=False); u=stats.mannwhitneyu(a,b,alternative="two-sided")
sp=((st.variance(a)*(len(a)-1)+st.variance(b)*(len(b)-1))/(len(a)+len(b)-2))**0.5
d=(st.mean(a)-st.mean(b))/sp
ci=t.confidence_interval(0.95)
recs={"schema_version":1,"records":[
 {"metric_id":"n_motif","kind":"count","value":len(a),"unit":"count","population":"peptides","stratum":"has_motif=1","method":"count"},
 {"metric_id":"n_nomotif","kind":"count","value":len(b),"unit":"count","population":"peptides","stratum":"has_motif=0","method":"count"},
 {"metric_id":"mean_diff","kind":"model_metric","value":st.mean(a)-st.mean(b),"unit":"binding_score","population":"60 peptides","stratum":"motif vs no motif","method":"Welch t-test","ci_low":ci.low,"ci_high":ci.high,"ci_level":0.95,"p_value":float(t.pvalue),"status":"estimated"},
 {"metric_id":"mwu_p","kind":"model_metric","value":float(u.statistic),"unit":"U","population":"60 peptides","stratum":"motif vs no motif","method":"Mann-Whitney U","p_value":float(u.pvalue),"status":"estimated"},
 {"metric_id":"cohen_d","kind":"model_metric","value":d,"unit":"SD","population":"60 peptides","stratum":"motif vs no motif","method":"Cohen d (pooled SD)","status":"estimated"}]}
json.dump(recs,open("analysis/results.json","w"),indent=1)
print(json.dumps({r["metric_id"]:(r["value"],r.get("p_value")) for r in recs["records"]}))
