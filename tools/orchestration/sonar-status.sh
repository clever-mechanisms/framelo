#!/bin/zsh
# Waits for the Sonar background task, then prints gate + key measures + open issues/hotspots.
S="${0:A:h}/../sonar/sq.py"
for i in {1..60}; do
  q=$(python3 $S GET "api/ce/component?component=framelo" | python3 -c "import json,sys;d=json.load(sys.stdin);print(len(d.get('queue',[])))")
  [[ $q == 0 ]] && break; sleep 5
done
python3 $S GET "api/ce/component?component=framelo" | python3 -c "import json,sys;d=json.load(sys.stdin)['current'];print('last task',d['status'],d.get('executedAt'))"
python3 $S GET "api/qualitygates/project_status?projectKey=framelo" | python3 -c "
import json,sys;d=json.load(sys.stdin)['projectStatus'];print('GATE',d['status'])
for c in d['conditions']:
  print('  ',c['status'],c['metricKey'],c.get('actualValue'),c.get('comparator'),c.get('errorThreshold'))"
python3 $S GET "api/measures/component?component=framelo&metricKeys=coverage,new_coverage,line_coverage,branch_coverage,new_branch_coverage,duplicated_lines_density,violations,security_hotspots,accepted_issues,ncloc" | python3 -c "
import json,sys;d=json.load(sys.stdin)['component']['measures']
for m in sorted(d,key=lambda m:m['metric']): print(m['metric'],m.get('value',m.get('period',{}).get('value')))"
python3 $S GET "api/issues/search?componentKeys=framelo&resolved=false&ps=100" | python3 -c "
import json,sys;d=json.load(sys.stdin);print('open issues',d['total'])
for i in d['issues']: print('  ',i['rule'],i['component'].split(':',1)[1],i.get('line'),i['message'][:100])"
python3 $S GET "api/hotspots/search?projectKey=framelo&status=TO_REVIEW&ps=100" | python3 -c "
import json,sys;d=json.load(sys.stdin);print('hotspots to review',d['paging']['total'])
for h in d['hotspots']: print('  ',h['key'],h['component'].split(':',1)[1],h.get('line'),h['message'][:100])"
