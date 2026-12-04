/**
 * Runs the FormValidator test cases (the same cases as FormValidatorTests.cs) and writes PASS/FAIL per case to the console.
 * Run with: node form-validator.test.mjs
 * Definitions and values are written with single quotes for readability; j() turns them into valid JSON.
 */

import { validate } from './form-validator.js';

let passed = 0,
    failed = 0;


// required, static fields
const basic = "[{'type':'FieldSet','id':'fs','fields':[{'type':'Field','id':'name','name':'name','required':true},{'type':'Field','id':'note','name':'note'}]}]";
check("required present", basic, "{'name':'Erik','note':null}", "");
check("required empty string", basic, "{'name':'','note':null}", "name:0");
check("required null", basic, "{'name':null,'note':null}", "name:0");
check("required missing key (static, tampered)", basic, "{'note':null}", "name:0");
check("optional missing key", basic, "{'name':'Erik'}", "");

// data types
const types = "[{'type':'FieldSet','id':'fs','fields':["
    + "{'type':'Field','id':'age','name':'age','validationSettings':{'dataType':0}},"
    + "{'type':'Field','id':'price','name':'price','validationSettings':{'dataType':1}},"
    + "{'type':'Field','id':'born','name':'born','validationSettings':{'dataType':2}},"
    + "{'type':'Field','id':'mail','name':'mail','validationSettings':{'dataType':3}},"
    + "{'type':'Field','id':'site','name':'site','validationSettings':{'dataType':4}}]}]";
check("valid data types", types, "{'age':'42','price':'9.95','born':'1980-05-17','mail':'a@b.nl','site':'https://componyx.com'}", "");
check("invalid data types", types, "{'age':'4.2','price':'abc','born':'2026-02-30','mail':'ab.nl','site':'componyx.com'}", "age:1|born:1|mail:1|price:1|site:1");
check("number value instead of string", types, "{'age':42,'price':9.95,'born':null,'mail':null,'site':null}", "");

// length, range, pattern, compare
const rules = "[{'type':'FieldSet','id':'fs','fields':["
    + "{'type':'Field','id':'code','name':'code','validationSettings':{'minLength':3,'maxLength':5}},"
    + "{'type':'Field','id':'qty','name':'qty','validationSettings':{'dataType':0,'minRange':1,'maxRange':10}},"
    + "{'type':'Field','id':'zip','name':'zip','validationSettings':{'pattern':'^[0-9]{4}[A-Z]{2}$'}},"
    + "{'type':'Field','id':'start','name':'start','validationSettings':{'dataType':2}},"
    + "{'type':'Field','id':'end','name':'end','validationSettings':{'dataType':2,'compareFieldId':'start','compareOperator':'>='}}]}]";
check("rules valid", rules, "{'code':'abcd','qty':'5','zip':'5741AB','start':'2026-01-01','end':'2026-02-01'}", "");
check("rules invalid", rules, "{'code':'ab','qty':'11','zip':'5741ab','start':'2026-03-01','end':'2026-02-01'}", "code:2|end:5|qty:3|zip:4");

// options
const options = "[{'type':'FieldSet','id':'fs','fields':["
    + "{'type':'Field','id':'gender','name':'gender','required':true,'options':[{'value':'f'},{'value':'m'}]},"
    + "{'type':'Field','id':'colors','name':'colors','options':[{'value':'red'},{'value':'blue'}]},"
    + "{'type':'Field','id':'level','name':'level','options':[{'value':1},{'value':2}]},"
    + "{'type':'Field','id':'free','name':'free','options':[{'value':'a'}],'componentSettings':{'allowInput':true}},"
    + "{'type':'Field','id':'remote','name':'remote','options':[{'value':'a'}],'dataSourceId':'ds1'}]}]";
check("options valid", options, "{'gender':'f','colors':['red','blue'],'level':'2','free':'zzz','remote':'zzz'}", "");
check("options invalid", options, "{'gender':'x','colors':['red','green'],'level':'3','free':null,'remote':null}", "colors:1|gender:1|level:1");

const picks = "[{'type':'FieldSet','id':'fs','fields':[{'type':'Field','id':'picks','name':'picks','options':[{'value':'a'},{'value':'b'},{'value':'c'}],'validationSettings':{'minLength':2}}]}]";
check("multi-value length", picks, "{'picks':['a']}", "picks:2");

// conditional fields (rules)
const conditional = "[{'type':'FieldSet','id':'fs','fields':["
    + "{'type':'Field','id':'other','name':'other','options':[{'value':'yes'},{'value':'no'}]},"
    + "{'type':'Field','id':'explain','name':'explain','required':true,'visible':false,'ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'other','comparisonOperator':'equal','value':'yes'}]}],'actions':[{'runtimeActionId':'show'}]}]}]}]";
check("conditional hidden by rule", conditional, "{'other':'no'}", "");
check("conditional shown and empty", conditional, "{'other':'yes','explain':null}", "explain:0");
check("conditional shown and filled", conditional, "{'other':'yes','explain':'because'}", "");
check("conditional shown but key missing (tampered)", conditional, "{'other':'yes'}", "explain:0");

const targetSet = "[{'type':'FieldSet','id':'a','fields':[{'type':'Field','id':'toggle','name':'toggle','ruleCases':[{'actions':[{'runtimeActionId':'hide','targetFieldSetId':'b'}]}]}]},"
    + "{'type':'FieldSet','id':'b','fields':[{'type':'Field','id':'inner','name':'inner','required':true}]}]";
check("field in a set targeted by a rule, missing", targetSet, "{'toggle':'x'}", "");

// hidden or disabled by design, no rules
const design = "[{'type':'FieldSet','id':'fs','fields':[{'type':'Field','id':'secret','name':'secret','required':true,'visible':false},{'type':'Field','id':'locked','name':'locked','required':true,'disabled':true}]},"
    + "{'type':'FieldSet','id':'hiddenSet','visible':false,'fields':[{'type':'Field','id':'deep','name':'deep','required':true}]}]";
check("hidden or disabled by design are skipped", design, "{}", "");

// binding keys
const nested = "[{'type':'FieldSet','id':'fs','fields':[{'type':'Field','id':'city','name':'city','bindingKey':'address.city','required':true}]}]";
check("nested binding key", nested, "{'address':{'city':''}}", "address.city:0");

// repeatable set
const repeat = "[{'type':'FieldSet','id':'people','repeatable':true,'maxRepeats':2,'fields':[{'type':'Field','id':'person','name':'person','required':true}]}]";
check("repeatable valid", repeat, "{'people':[{'person':'a'},{'person':'b'}]}", "");
check("repeatable empty item", repeat, "{'people':[{'person':'a'},{'person':''}]}", "people[1].person:0");
check("repeatable too many", repeat, "{'people':[{'person':'a'},{'person':'b'},{'person':'c'}]}", "people:3");
check("repeatable missing entirely (static)", repeat, "{}", "people[0].person:0");

const hiddenRepeat = "[{'type':'FieldSet','id':'fs','fields':[{'type':'Field','id':'kids','name':'kids','ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'kids','comparisonOperator':'equal','value':'no'}]}],'actions':[{'runtimeActionId':'hide','targetFieldSetId':'children'}]}]}],"
    + "'fieldSets':[{'type':'FieldSet','id':'children','repeatable':true,'maxRepeats':1,'fields':[{'type':'Field','id':'child','name':'child'}]}]}]";
check("repeatable too many but hidden by a rule", hiddenRepeat, "{'kids':'no','children':[{'child':'a'},{'child':'b'}]}", "");
check("repeatable too many and shown", hiddenRepeat, "{'kids':'yes','children':[{'child':'a'},{'child':'b'}]}", "children:3");

// sections and branching
const branching = "["
    + section("s1", "{'type':'Field','id':'q1','name':'q1','required':true,'ruleCases':[{'actions':[{'runtimeActionId':'show_section','value':'s4'}]}]}") + ","
    + section("s2", "{'type':'Field','id':'q2','name':'q2','required':true}") + ","
    + section("s3", "{'type':'Field','id':'q3','name':'q3','required':true}") + ","
    + section("s4", "{'type':'Field','id':'q4','name':'q4','required':true}") + "]";
check("skipped sections may be missing", branching, "{'q1':'x','q4':'y'}", "");
check("section 1 and target section stay strict", branching, "{}", "q1:0|q4:0");
check("jumped section submitted empty is skipped", branching, "{'q1':'x','q2':'','q4':'y'}", "");

const conditionalJump = "["
    + section("s1", "{'type':'Field','id':'q1','name':'q1','ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'q1','comparisonOperator':'equal','value':'jump'}]}],'actions':[{'runtimeActionId':'show_section','value':'s3'}]}]}") + ","
    + section("s2", "{'type':'Field','id':'q2','name':'q2','required':true}") + ","
    + section("s3", "{'type':'Field','id':'q3','name':'q3'}") + "]";
check("jump taken: section skipped", conditionalJump, "{'q1':'jump','q2':null}", "");
check("jump not taken: section checked", conditionalJump, "{'q1':'stay','q2':null}", "q2:0");

const endForm = "["
    + section("s1", "{'type':'Field','id':'q1','name':'q1','ruleCases':[{'actions':[{'runtimeActionId':'end_form'}]}]}") + ","
    + section("s2", "{'type':'Field','id':'q2','name':'q2','required':true}") + "]";
check("end_form makes later sections skippable", endForm, "{'q1':'x'}", "");

const hiddenRun = "["
    + section("s1", "{'type':'Field','id':'q1','name':'q1','required':true}") + ","
    + section("s2", "{'type':'Field','id':'q2','name':'q2','required':true}") + ","
    + section("s3", "{'type':'Field','id':'q3','name':'q3','ruleCases':[{'runVisibility':'section_hidden','actions':[{'runtimeActionId':'show_section','value':'s3'}]}]}") + "]";
check("section_hidden jump counts from the first section", hiddenRun, "{}", "q1:0");

const back = "["
    + section("s1", "{'type':'Field','id':'q1','name':'q1','required':true}") + ","
    + section("s2", "{'type':'Field','id':'q2','name':'q2','required':true,'ruleCases':[{'actions':[{'runtimeActionId':'show_section','value':'s1'}]}]}") + "]";
check("jump back skips nothing", back, "{}", "q1:0|q2:0");

// rules evaluated with the submitted values: required, optional, disable, repeat items, actions that may wait
const ruleState = "[{'type':'FieldSet','id':'fs','fields':["
    + "{'type':'Field','id':'sms','name':'sms','options':[{'value':'yes'},{'value':'no'}]},"
    + "{'type':'Field','id':'phone','name':'phone','ruleCases':[" + rule("sms", "equal", "'yes'", "required") + "]},"
    + "{'type':'Field','id':'fax','name':'fax','required':true,'ruleCases':[" + rule("sms", "equal", "'yes'", "optional") + "]},"
    + "{'type':'Field','id':'mail','name':'mail','required':true,'ruleCases':[" + rule("sms", "equal", "'yes'", "disable") + "]},"
    + "{'type':'Field','id':'age','name':'age'},"
    + "{'type':'Field','id':'guardian','name':'guardian','ruleCases':[" + rule("age", "less_than", "'18'", "required") + "]}]}]";
check("rules with sms yes, age 15", ruleState, "{'sms':'yes','phone':null,'fax':null,'mail':null,'age':15,'guardian':null}", "guardian:0|phone:0");
check("rules with sms no, age 30", ruleState, "{'sms':'no','phone':null,'fax':null,'mail':null,'age':30,'guardian':null}", "fax:0|mail:0");

const repeatRule = "[{'type':'FieldSet','id':'persons','repeatable':true,'fields':["
    + "{'type':'Field','id':'hasPartner','name':'hasPartner'},"
    + "{'type':'Field','id':'partnerName','name':'partnerName','ruleCases':[" + rule("hasPartner", "equal", "'yes'", "required") + "]}]}]";
check("rule per repeat item", repeatRule, "{'persons':[{'hasPartner':'yes','partnerName':null},{'hasPartner':'no','partnerName':null}]}", "persons[0].partnerName:0");

const waiting = "[{'type':'FieldSet','id':'fs','fields':["
    + "{'type':'Field','id':'sms','name':'sms'},"
    + "{'type':'Field','id':'phone','name':'phone','ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'sms','comparisonOperator':'equal','value':'yes'}]}],'actions':[{'runtimeActionId':'confirm'},{'runtimeActionId':'required'}]}]},"
    + "{'type':'Field','id':'note','name':'note','visible':false,'required':true,'ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'sms','comparisonOperator':'equal','value':'yes'}]}],'actions':[{'runtimeActionId':'confirm'},{'runtimeActionId':'show'}]}]}]}]";
check("after an action that may wait: required not checked", waiting, "{'sms':'yes','phone':null}", "");
check("after an action that may wait: the key decides", waiting, "{'sms':'yes','phone':null,'note':null}", "note:0");

const alertFirst = "[{'type':'FieldSet','id':'fs','fields':[{'type':'Field','id':'sms','name':'sms'},"
    + "{'type':'Field','id':'phone','name':'phone','ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'sms','comparisonOperator':'equal','value':'yes'}]}],'actions':[{'runtimeActionId':'alert'},{'runtimeActionId':'required'}]}]}]}]";
check("after an alert (doesn't wait): required checked", alertFirst, "{'sms':'yes','phone':null}", "phone:0");

const shared = "[{'type':'FieldSet','id':'minor','fields':[{'type':'Field','id':'isMinor','name':'isMinor'},{'type':'Field','id':'newsletter','name':'newsletter'}]},"
    + "{'type':'FieldSet','id':'contact','fields':["
    + "{'type':'Field','id':'email','name':'email','ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'isMinor','comparisonOperator':'equal','value':'yes'}]}],'actions':[{'runtimeActionId':'optional','targetFieldSetId':'contact'}]}]},"
    + "{'type':'Field','id':'phone','name':'phone','ruleCases':[{'ruleGroups':[{'rules':[{'sourceId':'newsletter','comparisonOperator':'equal','value':'yes'}]}],'actions':[{'runtimeActionId':'required','targetFieldSetId':'contact'}]}]}]}]";
check("rules of two fields set the same state: required not checked", shared, "{'isMinor':'yes','newsletter':'yes','email':null,'phone':null}", "");


console.log();
console.log(passed + ' passed, ' + failed + ' failed');

function check(title, definition, values, expected)
{
    const errors = validate(j(definition), j(values)).errors,
        actual = Object.keys(errors).sort().map(path => path + ':' + errors[path].join(',')).join('|'); // sorted by path, so the order of the checks doesn't matter

    if (actual === expected)
    {
        passed++;
        console.log('PASS  ' + title);
    }
    else
    {
        failed++;
        console.log('FAIL  ' + title);
        console.log('      expected ' + expected);
        console.log('      actual   ' + actual);
    }
}

function section(id, field)
{
    return "{'type':'Section','id':'" + id + "','fieldSets':[{'type':'FieldSet','id':'" + id + "_set','fields':[" + field + "]}]}";
}

function rule(sourceId, comparisonOperator, value, actionId)
{
    return "{'ruleGroups':[{'rules':[{'sourceId':'" + sourceId + "','comparisonOperator':'" + comparisonOperator + "','value':" + value + "}]}],'actions':[{'runtimeActionId':'" + actionId + "'}]}";
}

function j(text)
{
    return text.replaceAll("'", '"');
}
